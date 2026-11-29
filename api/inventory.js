const app = require("express")();
const server = require("http").Server(app);
const bodyParser = require("body-parser");
const Datastore = require("@seald-io/nedb");
const async = require("async");
const sanitizeFilename = require('sanitize-filename');
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const {filterFile} = require('../assets/js/utils');
const validFileTypes = [
    "image/jpg",
    "image/jpeg",
    "image/png",
    "image/webp"];
const maxFileSize = 2097152 //2MB = 2*1024*1024
const validator = require("validator");
const crypto = require('crypto');
const { validPrice, priceHistory, pricingTimeline } = require('./pricing');
const appName = process.env.APPNAME;
const appData = process.env.APPDATA;
const dbPath = path.join(
    appData,
    appName,
    "server",
    "databases",
    "inventory.db",
);

const storage = multer.diskStorage({
    destination: path.join(appData, appName, "uploads"),
    filename: function (req, file, callback) {
        callback(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${path.extname(file.originalname)}`);
    },
});

const upload = multer({
  storage: storage,
  limits: { fileSize: maxFileSize },
  fileFilter: filterFile,
}).single("imagename");


app.use(bodyParser.json());

module.exports = app;

let inventoryDB = new Datastore({
    filename: dbPath,
    autoload: true,
});
app.inventoryDB = inventoryDB;

inventoryDB.ensureIndex({ fieldName: "_id", unique: true });
const stockMovementsDB = require('./stock')(app, inventoryDB, appData, appName);
require('./receiving')(app, inventoryDB, stockMovementsDB, appData, appName);

function generateUniqueProductId(callback) {
    let candidateId = Number(`${Date.now()}${Math.floor(Math.random() * 1000).toString().padStart(3, "0")}`);

    inventoryDB.findOne({ _id: candidateId }, function (err, existingProduct) {
        if (err) {
            callback(err);
            return;
        }

        if (existingProduct) {
            generateUniqueProductId(callback);
            return;
        }

        callback(null, candidateId);
    });
}

/**
 * GET endpoint: Get the welcome message for the Inventory API.
 *
 * @param {Object} req request object.
 * @param {Object} res response object.
 * @returns {void}
 */
app.get("/", function (req, res) {
    res.send("Inventory API");
});

/**
 * GET endpoint: Get product details by product ID.
 *
 * @param {Object} req request object with product ID as a parameter.
 * @param {Object} res response object.
 * @returns {void}
 */
app.get('/product/new-code', function (_req, res) {
    function generate(remaining) {
        if (!remaining) return res.status(503).json({ error: 'Impossible de générer un code unique.' });
        const code = `EP${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
        inventoryDB.findOne({ barcode: code }, function (error, existing) {
            if (error) return res.sendStatus(500);
            if (existing) return generate(remaining - 1);
            res.json({ code });
        });
    }
    generate(5);
});
app.get('/product/:productId/pricing', function (req, res) {
    const id = Number(req.params.productId);
    if (!Number.isSafeInteger(id)) return res.sendStatus(400);
    inventoryDB.findOne({ _id: id }, function (error, product) {
        if (error) return res.sendStatus(500);
        if (!product) return res.sendStatus(404);
        app.receiptsDB.find({}, function (receiptError, receipts) {
            if (receiptError) return res.sendStatus(500);
            res.json({ purchasePrice: product.purchasePrice ?? null, sellingPrice: product.price,
                history: pricingTimeline(product, receipts) });
        });
    });
});
app.get("/product/:productId", function (req, res) {
    if (!req.params.productId) {
        res.status(500).send("ID field is required.");
    } else {
        inventoryDB.findOne(
            {
                _id: parseInt(req.params.productId),
            },
            function (err, product) {
                res.send(product);
            },
        );
    }
});

/**
 * GET endpoint: Get details of all products.
 *
 * @param {Object} req request object.
 * @param {Object} res response object.
 * @returns {void}
 */
app.get("/products", function (req, res) {
    inventoryDB.find({}, function (err, docs) {
        res.send(docs);
    });
});

app.get("/products/category-counts", function (req, res) {
    inventoryDB.find({}, { category: 1 }, function (err, products) {
        if (err) return res.status(500).json({ error: "Could not load category counts." });
        const counts = Object.create(null);
        for (const product of products) {
            const key = String(product.category || "0");
            counts[key] = (counts[key] || 0) + 1;
        }
        res.json({ counts, total: products.length });
    });
});

app.get("/products/page", function (req, res) {
    const page = Number(req.query.page || 1);
    const pageSize = Number(req.query.pageSize || 24);
    const search = String(req.query.q || '').trim();
    const category = String(req.query.category || '').trim();
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) ||
        pageSize < 1 || pageSize > 100 || search.length > 100 || category.length > 100) {
        return res.status(400).json({ error: 'Invalid product page request.' });
    }
    const filters = [];
    if (category && category !== '0') filters.push({ category });
    if (search) {
        const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const pattern = new RegExp(escaped, 'i');
        filters.push({ $or: [{ name: pattern }, { barcode: pattern }, { reference: pattern }, { supplier: pattern }] });
    }
    const query = filters.length === 2 ? { $and: filters } : filters[0] || {};
    inventoryDB.count(query, function (countErr, total) {
        if (countErr) return res.status(500).json({ error: 'Could not count products.' });
        const currentPage = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
        inventoryDB.find(query).sort({ _id: -1 }).skip((currentPage - 1) * pageSize).limit(pageSize).exec(function (findErr, items) {
            if (findErr) return res.status(500).json({ error: 'Could not load products.' });
            res.json({ items, total, page: currentPage, pageSize });
        });
    });
});

app.post("/products/stocks", function (req, res) {
    const ids = req.body.ids;
    if (!Array.isArray(ids) || ids.length > 1000 || ids.some(id => !Number.isSafeInteger(Number(id)))) {
        return res.status(400).json({ error: 'Invalid product IDs.' });
    }
    inventoryDB.find({ _id: { $in: ids.map(Number) } }, function (err, products) {
        if (err) return res.status(500).json({ error: 'Could not load product stock.' });
        res.json(products.map(({ _id, quantity, stock }) => ({ _id, quantity, stock })));
    });
});

/**
 * POST endpoint: Create or update a product.
 *
 * @param {Object} req request object with product data in the body.
 * @param {Object} res response object.
 * @returns {void}
 */
app.post("/product", function (req, res) {
    upload(req, res, function (err) {

        if (err) {
            if (err instanceof multer.MulterError) {
                console.error('Upload Error:', err);
                return res.status(400).json({
                    error: 'Upload Error',
                    message: err.message,
                });
            } else {
                console.error('Unknown Error:', err);
                return res.status(500).json({
                    error: 'Internal Server Error',
                    message: err.message,
                });
            }
        }

    const image = req.file ? sanitizeFilename(req.file.filename) : '';
    const removeImage = req.body.remove === '1' && !req.file;

    const purchasePrice = validPrice(req.body.purchasePrice);
    const sellingPrice = validPrice(req.body.price, true);
    if (purchasePrice === undefined || sellingPrice === undefined) {
        if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
        return res.status(400).json({ error: 'Prix invalide', message: "Saisissez un prix d'achat et un prix de vente valides." });
    }
    const expirationDate = String(req.body.expirationDate || '').trim();
    const canExpire = req.body.canExpire === 'on' || (req.body.canExpire === undefined && Boolean(expirationDate));
    if (canExpire && !require('moment')(expirationDate, 'DD-MMM-YYYY', true).isValid()) {
        if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
        return res.status(400).json({ error: 'Date d\'expiration invalide', message: "Indiquez une date d'expiration valide pour ce produit." });
    }
    let Product = {
        _id: parseInt(validator.escape(req.body.id)),
        barcode: validator.escape(req.body.barcode).trim(),
        canExpire,
        expirationDate: canExpire ? validator.escape(expirationDate) : '',
        price: sellingPrice,
        purchasePrice,
        category: validator.escape(req.body.category),
        supplier: validator.escape(req.body.supplier || ""),
        quantity:
            validator.escape(req.body.quantity) == ""
                ? 100
                : validator.escape(req.body.quantity),
        name: validator.escape(req.body.name),
        stock: req.body.stock === "on" ? 0 : 1,
        minStock: validator.escape(req.body.minStock),
        img: image,
        imageVersion: req.file ? crypto.randomBytes(8).toString('hex') : undefined,
    };

    const barcodeNumber = Number(validator.unescape(Product.barcode));
    const barcodeValues = [Product.barcode];
    if (Number.isSafeInteger(barcodeNumber)) barcodeValues.push(barcodeNumber);
    inventoryDB.findOne({ barcode: { $in: barcodeValues } }, function (lookupError, duplicate) {
    if (lookupError) {
        if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
        return res.status(500).json({ error: 'Impossible de vérifier le code-barres.' });
    }
    if (duplicate && duplicate._id !== Product._id) {
        if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
        return res.status(409).json({ error: 'Ce code-barres appartient déjà à un autre produit.' });
    }
    if (validator.escape(req.body.id) === "") {
        generateUniqueProductId(function (idErr, productId) {
            if (idErr) {
                if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
                console.error(idErr);
                res.status(500).json({
                    error: "Internal Server Error",
                    message: "An unexpected error occurred.",
                });
                return;
            }

            Product._id = productId;
            Product.priceHistory = priceHistory(null, purchasePrice, sellingPrice);
            inventoryDB.insert(Product, function (err, product) {
                if (err) {
                    if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
                    console.error(err);
                    res.status(500).json({
                        error: "Internal Server Error",
                        message: "An unexpected error occurred.",
                    });
                } else {
                    res.sendStatus(200);
                }
            });
        });
    } else {
        inventoryDB.findOne({ _id: Product._id }, function (findError, existing) {
            if (findError || !existing) {
                if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
                return res.status(findError ? 500 : 404).json({ error: 'Produit introuvable.' });
            }
            const { _id, ...editableProduct } = Product;
            editableProduct.img = req.file ? image : removeImage ? '' : existing.img || '';
            editableProduct.purchasePrice = purchasePrice ?? validPrice(existing.purchasePrice);
            editableProduct.imageVersion = req.file ? Product.imageVersion : existing.imageVersion;
            editableProduct.priceHistory = priceHistory(existing, editableProduct.purchasePrice, sellingPrice);
            editableProduct.priceBasis = 'manual';
            editableProduct.reviewRequired = false;
            inventoryDB.update({ _id: Product._id }, { $set: editableProduct }, {}, function (err) {
                if (err) {
                    if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
                    console.error(err);
                    res.status(500).json({
                        error: "Internal Server Error",
                        message: "An unexpected error occurred.",
                    });
                } else {
                    if (removeImage && existing.img) fs.promises.unlink(path.join(appData, appName, 'uploads', sanitizeFilename(existing.img))).catch(() => {});
                    res.sendStatus(200);
                }
            });
        });
    }
    });
    });
});

require('./catalogImport')(app, inventoryDB, generateUniqueProductId, appData, appName);

// Apply prices from a portable catalogue to previously imported, unpriced
// products. A shop price entered later is never overwritten.
app.post('/products/prices', function (req, res) {
    const entries = req.body && req.body.prices;
    if (!Array.isArray(entries) || entries.length < 1 || entries.length > 1000) {
        return res.status(400).json({ error: 'Provide 1 to 1000 product prices.' });
    }
    const keys = new Set();
    for (const entry of entries) {
        if (!entry || typeof entry.source_key !== 'string' || !entry.source_key ||
            entry.source_key.length > 500 || keys.has(entry.source_key) ||
            !/^\d{1,9}(?:\.\d{1,2})?$/.test(String(entry.selling_price_mad)) ||
            Number(entry.selling_price_mad) <= 0) {
            return res.status(400).json({ error: 'Invalid or duplicate product price.' });
        }
        keys.add(entry.source_key);
    }
    let updated = 0;
    let skipped = 0;
    let index = 0;
    function next() {
        if (index === entries.length) return res.json({ updated, skipped, total: entries.length });
        const entry = entries[index++];
        inventoryDB.update(
            { sourceKey: entry.source_key, price: { $in: ['0', '0.00', 0] } },
            { $set: { price: Number(entry.selling_price_mad).toFixed(2),
                      priceBasis: 'sample', reviewRequired: true } },
            {},
            function (err, count) {
                if (err) return res.status(500).json({ error: err.message, updated, skipped });
                if (count) updated++;
                else skipped++;
                next();
            }
        );
    }
    next();
});

/**
 * DELETE endpoint: Delete a product by product ID.
 *
 * @param {Object} req request object with product ID as a parameter.
 * @param {Object} res response object.
 * @returns {void}
 */
app.delete("/product/:productId", function (req, res) {
    inventoryDB.remove(
        {
            _id: parseInt(req.params.productId),
        },
        function (err, numRemoved) {
            if (err) {
                console.error(err);
                res.status(500).json({
                    error: "Internal Server Error",
                    message: "An unexpected error occurred.",
                });
            } else {
                res.sendStatus(200);
            }
        },
    );
});

/**
 * POST endpoint: Find a product by SKU code.
 *
 * @param {Object} req request object with SKU code in the body.
 * @param {Object} res response object.
 * @returns {void}
 */

app.post("/product/sku", function (req, res) {
    let sku = validator.escape(req.body.skuCode);
    const legacyNumber = Number(sku);
    const barcodeValues = [sku];
    if (Number.isSafeInteger(legacyNumber)) barcodeValues.push(legacyNumber);
    inventoryDB.findOne(
        {
            barcode: { $in: barcodeValues },
        },
        function (err, doc) {
            if (err) {
                console.error(err);
                res.status(500).json({
                    error: "Internal Server Error",
                    message: "An unexpected error occurred.",
                });
            } else if (doc || !Number.isSafeInteger(legacyNumber)) {
                res.send(doc);
            } else {
                inventoryDB.findOne({ _id: legacyNumber }, function (idErr, byId) {
                    if (idErr) return res.status(500).json({ error: "Could not find product." });
                    res.send(byId);
                });
            }
        },
    );
});

/**
 * Decrement inventory quantities based on a list of products in a transaction.
 *
 * @param {Array} products - List of products in the transaction.
 * @returns {void}
 */
app.decrementInventory = function (products, done, saleReference) {
    if (!Array.isArray(products) || products.length === 0) {
        return done(new Error("A sale must contain at least one product."));
    }

    const quantities = new Map();
    for (const transactionProduct of products) {
        const productId = Number(transactionProduct.id);
        const soldQuantity = Number(transactionProduct.quantity);
        if (!Number.isSafeInteger(productId) || !Number.isSafeInteger(soldQuantity) || soldQuantity <= 0) {
            return done(new Error("Invalid product or quantity in sale."));
        }
        quantities.set(productId, (quantities.get(productId) || 0) + soldQuantity);
    }

    const changes = [];
    async.eachSeries(quantities, function (entry, callback) {
        const [productId, soldQuantity] = entry;
        inventoryDB.findOne(
            { _id: productId },
            function (err, product) {
                if (err) return callback(err);
                if (!product) return callback(new Error("Product no longer exists."));
                if (product.stock === 0) return callback();

                const available = Number(product.quantity);
                if (!Number.isSafeInteger(available) || available < soldQuantity) {
                    return callback(new Error("Insufficient stock for " + product.name + "."));
                }

                changes.push({ productId, productName: product.name, previous: product.quantity, remaining: available - soldQuantity });
                callback();
            },
        );
    }, function (checkErr) {
        if (checkErr) return done(checkErr);

        const applied = [];
        async.eachSeries(changes, function (change, callback) {
            inventoryDB.update(
                { _id: change.productId, quantity: change.previous },
                { $set: { quantity: change.remaining } },
                {},
                function (updateErr, updated) {
                    if (updateErr) return callback(updateErr);
                    if (updated !== 1) return callback(new Error("Stock changed during the sale. Please retry."));
                    applied.push(change);
                    callback();
                },
            );
        }, function (updateErr) {
            if (!updateErr) {
                const savedMovementIds = [];
                const date = new Date().toISOString();
                return async.eachSeries(applied, function (change, callback) {
                    stockMovementsDB.insert({
                        productId: change.productId, productName: change.productName,
                        date, mode: 'sale', change: change.remaining - Number(change.previous),
                        previous: Number(change.previous), quantity: change.remaining,
                        reference: saleReference || '', note: '',
                    }, function (insertErr, movement) {
                        if (!insertErr) savedMovementIds.push(movement._id);
                        callback(insertErr);
                    });
                }, function (movementErr) {
                    if (!movementErr) return done();
                    stockMovementsDB.remove({ _id: { $in: savedMovementIds } }, { multi: true }, function (removeErr) {
                        if (removeErr) console.error('Could not remove partial sale movements:', removeErr);
                        rollbackStock(movementErr);
                    });
                });
            }
            rollbackStock(updateErr);
        });

        function rollbackStock(reason) {
            async.eachSeries(applied.reverse(), function (change, callback) {
                inventoryDB.update(
                    { _id: change.productId, quantity: change.remaining },
                    { $set: { quantity: change.previous } },
                    {},
                    function (rollbackErr, restored) {
                        callback(rollbackErr || (restored !== 1 && new Error("Stock rollback failed.")));
                    },
                );
            }, function (rollbackErr) {
                if (rollbackErr) console.error("Could not restore stock after failed sale:", rollbackErr);
                done(rollbackErr || reason);
            });
        }
    });
};
