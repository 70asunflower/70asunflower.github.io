(() => {
  const mascot = document.querySelector('.mascot');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reset;
  function fire() {
    if (mascot.classList.contains('firing')) return;
    mascot.classList.add('firing');
    reset = window.setTimeout(() => mascot.classList.remove('firing'), reducedMotion.matches ? 500 : 900);
  }

  mascot.addEventListener('pointerenter', event => {
    if (event.pointerType === 'mouse' && !reducedMotion.matches) fire();
  });
  mascot.addEventListener('click', fire);
  reducedMotion.addEventListener('change', () => {
    window.clearTimeout(reset);
    mascot.classList.remove('firing');
  });

  // Use the compact titles only on the homepage, preserving Chirpy's update order.
  const titles = new Map(Array.from(document.querySelectorAll('#latest [data-short]'),
    link => [link.href, link.dataset.short]));
  for (const link of document.querySelectorAll('#access-lastmod a')) {
    if (titles.has(link.href)) {
      link.title = link.textContent;
      link.textContent = titles.get(link.href);
    }
  }
})();
