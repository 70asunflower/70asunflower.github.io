(() => {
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
