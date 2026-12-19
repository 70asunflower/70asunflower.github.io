document.getElementById('en-theme').addEventListener('click', () => {
  Theme.update(Theme.isDark ? 'light' : 'dark');
});

const menu = document.querySelector('details.en-mobile');
document.addEventListener('click', event => {
  if (!menu.contains(event.target)) menu.open = false;
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') menu.open = false;
});

const input = document.getElementById('filter-articles');
if (input) {
  const rows = [...document.querySelectorAll('.article-link')].map(link => ({
    link, text: (link.textContent + ' ' + link.dataset.tags).toLowerCase()
  }));
  const count = document.querySelector('.en-count');
  const url = new URL(location.href);
  input.value = url.searchParams.get('q') || '';
  function filter() {
    const words = input.value.trim().toLowerCase().split(/\s+/);
    let matches = 0;
    for (const row of rows) {
      row.link.hidden = !words.every(word => row.text.includes(word));
      if (!row.link.hidden) matches++;
    }
    count.textContent = matches ? matches + (matches === 1 ? ' article' : ' articles') : 'No matches. Try a shorter search.';
  }
  input.addEventListener('input', () => {
    if (input.value) url.searchParams.set('q', input.value);
    else url.searchParams.delete('q');
    history.replaceState(null, '', url);
    filter();
  });
  filter();
}
