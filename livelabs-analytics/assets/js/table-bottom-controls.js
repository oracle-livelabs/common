/* Mirror pagination below each table that only provides it in the top toolbar. */
(() => {
  "use strict";

  const tables = [
    [".views-table-wrap", ".views-table-panel", ".views-table-controls", "#views-page-size", "[data-views-previous]", "[data-views-page-label]", "[data-views-next]"],
    ["#all-data-panel > .table-wrap", "#all-data-panel", ".all-data-actions-top", "[data-all-data-page-size]", '[data-all-data-page="prev"]', "[data-all-data-page-label]", '[data-all-data-page="next"]'],
    [".inventory-table-wrap", ".inventory-results", ".inventory-table-tools", "[data-inventory-page-size]", '[data-inventory-page-action="previous"]', "[data-inventory-page-label]", '[data-inventory-page-action="next"]'],
    [".coverage-table-wrap", ".coverage-results", ".coverage-results-toolbar", "#author-contributor-page-size", '[data-author-contributor-page="previous"]', "#author-contributor-page-label", '[data-author-contributor-page="next"]'],
    [".assignment-table-scroll", "#assignment-browse-controls", ".assignment-table-toolbar", "#assignment-page-size", "#assignment-previous", "#assignment-page-number", "#assignment-next"],
    ["#quality-results .table-wrap, #changes .table-wrap, #review-history .table-wrap", "#quality-results, #changes, #review-history", ".admin-table-pagination", "[data-admin-page-size]", '[data-admin-page-action="previous"]', "[data-admin-page-label]", '[data-admin-page-action="next"]'],
    ["#tested-items .result-table", "#tested-items", ".result-table-toolbar", "[data-item-page-size]", "[data-item-previous]", ".result-page-label", "[data-item-next]"],
  ];

  const pagers = new WeakMap();

  function addPager(table, controls) {
    const [size, previous, page, next] = controls;
    const footer = document.createElement("div");
    footer.className = "table-bottom-controls";
    footer.setAttribute("role", "group");
    footer.setAttribute("aria-label", "Table pagination");

    const label = document.createElement("label");
    label.textContent = "Rows per page";
    const sizeCopy = document.createElement("select");
    label.append(sizeCopy);
    sizeCopy.addEventListener("change", () => {
      size.value = sizeCopy.value;
      size.dispatchEvent(new Event("change", { bubbles: true }));
      scheduleScan();
    });

    const makeButton = (source) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = source.className;
      button.textContent = source.textContent;
      if (source.hasAttribute("aria-label")) button.setAttribute("aria-label", source.getAttribute("aria-label"));
      button.addEventListener("click", () => {
        source.click();
        scheduleScan();
      });
      return button;
    };
    const previousCopy = makeButton(previous);
    const nextCopy = makeButton(next);
    const pageCopy = document.createElement("span");
    pageCopy.className = "table-bottom-page-label";
    footer.append(label, previousCopy, pageCopy, nextCopy);
    const oldFooter = pagers.get(table)?.footer;
    if (oldFooter) {
      const focusedControl = [...oldFooter.querySelectorAll("select, button")].indexOf(document.activeElement);
      oldFooter.replaceWith(footer);
      footer.querySelectorAll("select, button")[focusedControl]?.focus({ preventScroll: true });
    } else table.after(footer);

    const pager = { controls, footer, sync() {
      if (sizeCopy.innerHTML !== size.innerHTML) sizeCopy.innerHTML = size.innerHTML;
      if (sizeCopy.value !== size.value) sizeCopy.value = size.value;
      if (sizeCopy.disabled !== size.disabled) sizeCopy.disabled = size.disabled;
      if (previousCopy.disabled !== previous.disabled) previousCopy.disabled = previous.disabled;
      if (nextCopy.disabled !== next.disabled) nextCopy.disabled = next.disabled;
      if (pageCopy.textContent !== page.textContent) pageCopy.textContent = page.textContent;
    }};
    pagers.set(table, pager);
    return pager;
  }

  function updatePagers() {
    for (const [tableSelector, scopeSelector, toolbarSelector, ...controlSelectors] of tables) {
      for (const table of document.querySelectorAll(tableSelector)) {
        const toolbar = table.closest(scopeSelector)?.querySelector(toolbarSelector);
        if (!toolbar) continue;
        const controls = controlSelectors.map(selector => toolbar.querySelector(selector));
        if (!controls.every(Boolean)) continue;
        let pager = pagers.get(table);
        if (!pager || controls.some((control, index) => pager.controls[index] !== control)) {
          pager = addPager(table, controls);
        }
        pager.sync();
      }
    }
  }

  let framePending = false;
  function scheduleScan() {
    if (framePending) return;
    framePending = true;
    requestAnimationFrame(() => {
      framePending = false;
      updatePagers();
    });
  }

  function addBackToTop() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "analytics-back-to-top";
    button.textContent = "↑ To the top";
    button.setAttribute("aria-label", "To the top");
    button.hidden = true;
    document.body.append(button);

    const syncVisibility = () => {
      button.hidden = window.scrollY < 400;
    };
    window.addEventListener("scroll", syncVisibility, { passive: true });
    syncVisibility();

    button.addEventListener("click", () => {
      const heading = document.querySelector("h1");
      if (heading) {
        if (!heading.hasAttribute("tabindex")) {
          heading.tabIndex = -1;
          heading.addEventListener("blur", () => heading.removeAttribute("tabindex"), { once: true });
        }
        heading.focus({ preventScroll: true });
      }
      window.scrollTo({
        top: 0,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
    });
  }

  function initialize() {
    addBackToTop();
    updatePagers();
    new MutationObserver(scheduleScan).observe(document.body, {
      childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["disabled"],
    });
    document.addEventListener("change", scheduleScan, true);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
  else initialize();
})();
