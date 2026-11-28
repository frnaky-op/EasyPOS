(function (root) {
  function renderPriceChart(container, history, currency = 'MAD', language = 'fr') {
    const labels = {
      fr: { empty: 'Aucun historique de prix.', title: "Évolution des prix d'achat et de vente", buy: 'Achat', sell: 'Vente', events: 'événement(s)' },
      en: { empty: 'No price history yet.', title: 'Purchase and selling price history', buy: 'Purchase', sell: 'Sale', events: 'event(s)' },
      ar: { empty: 'لا يوجد سجل أسعار بعد.', title: 'تطور أسعار الشراء والبيع', buy: 'شراء', sell: 'بيع', events: 'أحداث' },
    }[language] || null;
    const label = labels || { empty: 'Aucun historique de prix.', title: 'Évolution des prix', buy: 'Achat', sell: 'Vente', events: 'événement(s)' };
    container.replaceChildren();
    if (!history?.length) {
      container.textContent = label.empty;
      return;
    }
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 360 180');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `${label.title} (${currency})`);
    svg.style.cssText = 'display:block;width:100%;height:auto;max-height:240px';
    const points = [];
    let buy = null, sell = null;
    for (const item of history) {
      if (item.purchasePrice != null) buy = Number(item.purchasePrice);
      if (item.sellingPrice != null) sell = Number(item.sellingPrice);
      points.push({ buy, sell, at: item.at });
    }
    const values = points.flatMap(point => [point.buy, point.sell]).filter(Number.isFinite);
    const max = Math.max(1, ...values) * 1.1;
    const x = index => 38 + index * 305 / Math.max(1, points.length - 1);
    const y = value => 147 - value / max * 120;
    const add = (tag, attrs, label) => {
      const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
      if (label) node.textContent = label;
      svg.append(node);
      return node;
    };
    for (let tick = 0; tick <= 2; tick++) {
      const value = max * tick / 2;
      add('line', { x1: 38, x2: 344, y1: y(value), y2: y(value), stroke: '#e0e8ea' });
      add('text', { x: 3, y: y(value) + 4, fill: '#697e86', 'font-size': 10 }, Math.round(value));
    }
    add('text', { x: 38, y: 165, fill: '#697e86', 'font-size': 10 }, String(points[0].at).slice(0, 10));
    if (points.length > 1) add('text', { x: 344, y: 165, fill: '#697e86', 'font-size': 10, 'text-anchor': 'end' }, String(points[points.length - 1].at).slice(0, 10));
    for (const [field, color] of [['buy', '#d9972e'], ['sell', '#236e78']]) {
      const series = points.map((point, index) => Number.isFinite(point[field]) ? `${x(index)},${y(point[field])}` : null).filter(Boolean);
      if (series.length > 1) add('polyline', { points: series.join(' '), fill: 'none', stroke: color, 'stroke-width': 3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
      points.forEach((point, index) => {
        if (!Number.isFinite(point[field])) return;
        const circle = add('circle', { cx: x(index), cy: y(point[field]), r: 4, fill: color });
        const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        title.textContent = `${point.at?.slice(0, 10) || ''} · ${field === 'buy' ? label.buy : label.sell} ${point[field].toFixed(2)} ${currency}`;
        circle.append(title);
      });
    }
    container.append(svg);
    const legend = document.createElement('small');
    legend.textContent = `● ${label.buy}   ● ${label.sell} · ${points.length} ${label.events}`;
    legend.style.cssText = 'display:block;margin-top:4px;color:#697e86';
    container.append(legend);
  }
  root.EasyPOSPriceChart = { renderPriceChart };
  if (typeof module !== 'undefined') module.exports = { renderPriceChart };
})(typeof window !== 'undefined' ? window : globalThis);
