// Small-screen helpers: folds the loadouts sidebar behind a toggle that shows the selected build,
// and keeps the active display tab scrolled into view in the sideways-scrolling tab bar.
(function () {
  const mq = window.matchMedia("(max-width: 760px)");
  const sidebar = document.querySelector(".sidebar");
  const head = sidebar && sidebar.querySelector(".side-head");
  const list = document.getElementById("loadout-list");
  if (!sidebar || !head || !list) return;

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "side-toggle";
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-controls", "loadout-list");
  toggle.innerHTML = '<span class="st-name">Loadouts</span><span class="st-count"></span><span class="st-caret">▾</span>';
  head.insertBefore(toggle, head.firstChild);

  const setOpen = open => {
    sidebar.classList.toggle("open", open);
    toggle.setAttribute("aria-expanded", String(open));
  };
  toggle.addEventListener("click", () => setOpen(!sidebar.classList.contains("open")));

  const refreshLabel = () => {
    const items = list.querySelectorAll(".loadout-item");
    const sel = list.querySelector(".loadout-item.selected .li-name");
    let name = "Choose a loadout";
    if (sel) {
      const copy = sel.cloneNode(true);
      copy.querySelectorAll("span").forEach(s => s.remove());   // drop the number, ♥ and ★ badges
      name = copy.textContent.trim() || name;
    }
    toggle.querySelector(".st-name").textContent = name;
    toggle.querySelector(".st-count").textContent = items.length ? `${items.length} builds` : "";
  };
  new MutationObserver(refreshLabel).observe(list, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  refreshLabel();

  // Picking a build on a phone closes the list so the build is in view.
  list.addEventListener("click", e => {
    if (!mq.matches) return;
    if (e.target.closest("button")) return;           // the reorder arrows keep it open
    if (!e.target.closest(".loadout-item")) return;
    setOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  // Keep the selected display tab visible when the tab bar scrolls sideways.
  const views = document.querySelector(".views");
  const showActiveTab = () => {
    const on = views && views.querySelector('[aria-selected="true"]');
    if (on && views.scrollWidth > views.clientWidth) {
      views.scrollTo({ left: on.offsetLeft - (views.clientWidth - on.offsetWidth) / 2, behavior: "smooth" });
    }
  };
  if (views) new MutationObserver(showActiveTab).observe(views, { subtree: true, attributes: true, attributeFilter: ["aria-selected"] });
})();
