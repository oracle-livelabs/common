(() => {
  "use strict";

  const descriptions = new Map([
    ["livelabs id", "LiveLabs identifier for this workshop or sprint. Use it to find the exact item."],
    ["wms id", "WMS identifier for the source record. A WMS ID can be shared by related LiveLabs items."],
    ["title", "Workshop or sprint title from the portfolio record."],
    ["council", "Council or product area assigned to this item in WMS."],
    ["category", "Council or product area assigned to this item in WMS."],
    ["last update", "Date of the latest captured commit that changed this item's mapped GitHub workshop path. This can include maintenance changes; it does not by itself prove that workshop content changed. A date appears only when the GitHub item path is mapped and matched by LiveLabs ID, WMS ID, and type."],
    ["author / owner", "Main author or owner listed for this item."],
    ["author", "Main author or owner listed for this item."],
    ["author email", "Email address listed for the main author or owner."],
    ["author / owner email", "Email address listed for the main author or owner."],
    ["additional contact", "A separate support or technical contact listed for this item. The contact type appears before the email address."],
    ["additional contact email", "A separate support or technical contact listed for this item. The contact type appears before the email address."],
    ["support contact email", "Support contact email listed for this item."],
    ["type", "Content type: Workshop or Sprint."],
    ["content type", "Content type: Workshop or Sprint."],
    ["views", "Number of recorded views in the selected period. The period is shown in the header or filter."],
    ["views 12m", "Recorded views in the last 12 months."],
    ["views 90d", "Recorded views in the last 90 days."],
    ["review priority", "Review priority ranges from 0% to 100%; higher means sooner. Weights: low demand up to 35%, content age 25%, P1 findings up to 22%, P2 up to 10%, P3 up to 5%, and missing main author 3%. Incomplete evidence makes the score provisional."],
    ["retire score", "0%–100% retirement-review score based on demand, update age, contact, and QA evidence. Higher values appear sooner; incomplete inputs make the score provisional."],
    ["review score", "0%–100% score based on available demand, update age, contact, and QA evidence. Higher values appear sooner; incomplete inputs make the score provisional."],
    ["score", "Ranking score for this table. Open the item's details to see the available score inputs and their weights."],
    ["errors found", "Count of confirmed author-facing QA findings reported for this item. Internal checks and findings awaiting verification are not counted as confirmed errors."],
    ["review status", "Review status saved from the Admin page. It is blank until an Admin status is assigned."],
    ["status", "Cleanup status set by an Admin. Its color reflects priority. Unassigned items have no status."],
    ["action", "Suggested follow-up based on saved review decisions and confirmed QA findings."],
    ["production url", "Published URL for the workshop or sprint."],
    ["completion date", "Date the workshop or sprint was completed, when recorded."],
    ["rank", "Position of this item in the current sorted results."],
    ["rank within type", "Position among workshops or sprints of the same type."],
    ["review priority availability", "Shows whether the review-priority score has enough evidence for a complete result."],
    ["source", "System or dataset that supplied this value."],
    ["errors found", "Count of confirmed author-facing QA findings for this item."],
    ["review band", "Group used to organize this item for review, such as lifecycle, retirement, or evidence review."],
    ["confidence", "How strongly the available source data supports this recommendation."],
    ["why included", "Short explanation of the evidence that placed this item in the review list."],
    ["publish status", "WMS publication state, such as Published."],
    ["publish type", "WMS audience classification, such as Public."],
    ["workflow status", "Current WMS workflow state. It is separate from an Admin review status."],
    ["views in the last 12 months", "Recorded views for this item over the last 12 months."],
    ["update evidence", "Source and scope used for the update-date evidence. A maintenance change may not reflect substantive content changes."],
    ["demand mapping", "How view data was matched to this item. Exact LiveLabs ID matching is the strongest item-level mapping."],
    ["within-type demand percentile", "The item's view percentile among workshops or sprints of the same type."],
    ["review state", "Review decision state recorded for this recommendation."],
    ["first publication verified", "Date of first publication when an authoritative source confirms it."],
    ["keep-active expiry", "Date when an approved keep-active exception expires, if one is recorded."],
    ["source snapshot", "Date of the source-data snapshot used to calculate this row."],
    ["author/contact", "Author or contact information available for this item."],
    ["review score availability", "Shows how many score inputs are available and which ones are missing."],
    ["review score inputs", "The data components used in the review score."],
    ["input", "Review-score component being measured."],
    ["points", "Percentage of review priority contributed by this input."],
    ["contribution (%)", "Percentage of review priority contributed by this input."],
    ["maximum", "Maximum percentage this input can add to review priority."],
    ["maximum (%)", "Maximum percentage this input can add to review priority."],
    ["views · last 12 months", "Recorded views in the last 12 months."],
    ["views · last 90 days", "Recorded views in the last 90 days."],
    ["views · last 30 days", "Recorded views in the last 30 days."],
    ["views · last 14 days", "Recorded views in the last 14 days."],
    ["views · last 7 days", "Recorded views in the last 7 days."],
  ]);

  const textFor = (element) => {
    const labelRow = element?.querySelector(":scope > .table-header-label-row") || element;
    const sortButton = [...(labelRow?.querySelectorAll("button") || [])]
      .find((button) => !button.classList.contains("table-header-help"));
    const text = sortButton?.textContent || [...(labelRow?.childNodes || [])]
      .filter((node) => !node.matches?.(".table-header-help"))
      .map((node) => node.textContent || "").join("");
    return String(text || "").replace(/\s+/g, " ").trim();
  };
  const normalized = (label) => label.toLocaleLowerCase().replace(/\s+/g, " ").trim();
  const describe = (label) => {
    const key = normalized(label).replace(/\s*[·—-]\s*/g, " ").replace(/\s+/g, " ");
    if (key.startsWith("views ")) return descriptions.get(key) || "Recorded views for the period shown in this column.";
    return descriptions.get(key) || `Value recorded for ${label}. Open the item details for more context.`;
  };

  const tooltipByButton = new WeakMap();
  const tooltipBindings = new Map();
  let tooltipSequence = 0;
  let activeTooltip = null;
  let closeTimer = null;

  function closeTooltip() {
    window.clearTimeout(closeTimer);
    if (!activeTooltip) return;
    activeTooltip.tooltip.hidden = true;
    activeTooltip = null;
  }

  function positionTooltip(button, tooltip) {
    if (!button.isConnected) return;
    const anchor = button.getBoundingClientRect();
    const bounds = tooltip.getBoundingClientRect();
    const padding = 12;
    const maxLeft = Math.max(padding, window.innerWidth - bounds.width - padding);
    const left = Math.max(padding, Math.min(anchor.left, maxLeft));
    const below = anchor.bottom + 8;
    const top = below + bounds.height <= window.innerHeight - padding
      ? below
      : Math.max(padding, anchor.top - bounds.height - 8);
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  function showTooltip(button, tooltip) {
    window.clearTimeout(closeTimer);
    if (activeTooltip && activeTooltip.tooltip !== tooltip) closeTooltip();
    activeTooltip = {button, tooltip};
    tooltip.hidden = false;
    positionTooltip(button, tooltip);
  }

  function scheduleTooltipClose(button, tooltip) {
    window.clearTimeout(closeTimer);
    closeTimer = window.setTimeout(() => {
      if (!button.matches(":hover, :focus") && !tooltip.matches(":hover")) closeTooltip();
    }, 120);
  }

  function wireTooltip(button, label) {
    let tooltip = tooltipByButton.get(button);
    if (!tooltip) {
      tooltip = document.createElement("span");
      tooltip.id = `table-header-tooltip-${++tooltipSequence}`;
      tooltip.className = "table-header-tooltip";
      tooltip.setAttribute("role", "tooltip");
      tooltip.hidden = true;
      document.body.append(tooltip);
      tooltipByButton.set(button, tooltip);
      tooltipBindings.set(button, tooltip);

      button.addEventListener("mouseenter", () => showTooltip(button, tooltip));
      button.addEventListener("focus", () => showTooltip(button, tooltip));
      button.addEventListener("mouseleave", () => scheduleTooltipClose(button, tooltip));
      button.addEventListener("blur", () => scheduleTooltipClose(button, tooltip));
      tooltip.addEventListener("mouseenter", () => window.clearTimeout(closeTimer));
      tooltip.addEventListener("mouseleave", () => scheduleTooltipClose(button, tooltip));
    }

    const description = describe(label);
    tooltip.textContent = description;
    button.removeAttribute("title");
    button.setAttribute("aria-describedby", tooltip.id);
    button.setAttribute("aria-label", `${label}. ${description}`);
  }

  function removeHelp(button) {
    if (!button) return;
    const tooltip = tooltipByButton.get(button);
    if (tooltip) {
      if (activeTooltip?.tooltip === tooltip) closeTooltip();
      tooltip.remove();
      tooltipBindings.delete(button);
      tooltipByButton.delete(button);
    }
    button.remove();
  }

  function cleanupDetachedTooltips() {
    tooltipBindings.forEach((tooltip, button) => {
      if (button.isConnected) return;
      if (activeTooltip?.tooltip === tooltip) closeTooltip();
      tooltip.remove();
      tooltipBindings.delete(button);
      tooltipByButton.delete(button);
    });
  }

  function ensureLabelRow(header, help) {
    let row = header.querySelector(":scope > .table-header-label-row");
    if (row) return row;
    row = document.createElement("span");
    row.className = "table-header-label-row";
    [...header.childNodes].forEach((node) => {
      if (node !== row) row.append(node);
    });
    header.append(row);
    return row;
  }

  function decorateTable(table) {
    const headers = [...table.querySelectorAll("thead tr:first-child th")];
    headers.forEach((header, index) => {
      const label = textFor(header);
      if (!label) return;
      if (!header.dataset.columnLabel) {
        header.dataset.columnLabel = normalized(label).startsWith("views ") ? "Views" : label;
      }
      table.querySelectorAll("tbody tr").forEach((row) => {
        const cell = row.cells[index];
        if (cell && cell.colSpan <= 1 && !cell.dataset.columnLabel) cell.dataset.columnLabel = header.dataset.columnLabel;
      });
      let help = header.querySelector(":scope > .table-header-label-row > .table-header-help, :scope > .table-header-help");
      if (normalized(label) === "#") {
        removeHelp(help);
        return;
      }
      ensureLabelRow(header, help);
      if (!help) {
        help = document.createElement("button");
        help.type = "button";
        help.className = "table-header-help";
        help.innerHTML = '<span aria-hidden="true">i</span>';
        header.querySelector(":scope > .table-header-label-row")?.append(help);
      }
      wireTooltip(help, label);
    });
  }

  function scan(root = document) {
    const tables = new Set();
    if (root.matches?.("table")) tables.add(root);
    root.querySelectorAll?.("table").forEach((table) => tables.add(table));
    tables.forEach(decorateTable);
    cleanupDetachedTooltips();
  }

  function initialize() {
    scan();
    new MutationObserver((entries) => {
      for (const entry of entries) {
        entry.addedNodes.forEach((node) => {
          if (node.nodeType !== Node.ELEMENT_NODE) return;
          scan(node);
        });
      }
    }).observe(document.body, {childList:true, subtree:true});
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeTooltip();
    });
    window.addEventListener("resize", () => {
      if (activeTooltip) positionTooltip(activeTooltip.button, activeTooltip.tooltip);
    });
    document.addEventListener("scroll", () => {
      if (activeTooltip) positionTooltip(activeTooltip.button, activeTooltip.tooltip);
    }, {capture:true, passive:true});
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, {once:true});
  else initialize();
})();
