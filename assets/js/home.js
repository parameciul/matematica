// Home page: the newest materials of all grades, and the material count and last update of each grade.
(function () {
  const box = document.getElementById('whats-new');
  const NEWEST = 6;
  const generated = Boolean(box && box.childElementCount);
  let data = null;
  let failed = false;

  // The page already holds the counts and the list as the generator wrote them.
  // They stay until the data is here, and also when it cannot be read: clearing
  // them first made the page jump twice on every visit.
  function renderTiles() {
    if (!data) return;
    const summary = Catalog.gradeSummary(data, getLang());
    document.querySelectorAll('[data-count]').forEach((node) => {
      const s = summary[Number(node.getAttribute('data-count'))];
      node.textContent = s ? Site.countLabel(s.count) : '';
    });
    document.querySelectorAll('[data-updated]').forEach((node) => {
      const s = summary[Number(node.getAttribute('data-updated'))];
      node.textContent = s && s.latest ? t('common.updated').replace('{date}', Site.formatDate(s.latest)) : '';
    });
  }

  function renderNewest() {
    if (!box || (!data && generated)) return;
    box.textContent = '';
    if (failed) {
      box.appendChild(Site.el('p', 'message', t('error.load')));
      return;
    }
    if (!data) {
      box.appendChild(Site.el('p', 'message', t('common.loading')));
      return;
    }
    const items = Catalog.latestMaterials(data, NEWEST, getLang());
    if (!items.length) {
      box.appendChild(Site.el('p', 'message', t('home.newEmpty')));
      return;
    }
    const list = Site.el('ul', 'material-list');
    items.forEach(({ material, topic }) => list.appendChild(Site.materialRow(material, topic, { grade: true, topic: true })));
    box.appendChild(list);
  }

  function render() {
    renderTiles();
    renderNewest();
  }

  render();
  Site.loadData().then(
    (loaded) => {
      data = loaded;
      render();
    },
    () => {
      failed = true;
      render();
    },
  );
  Site.onLangChange(render);
})();
