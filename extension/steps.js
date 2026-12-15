// Step tracker at the top of the panel: one number badge per step, joined by a
// thin connector. The panel passes the same step list it gives friendly.js, so
// labels stay in sync across the flow.
export const DEFAULT_STEPS = [
  { id: "pick", label: "고르기" },
  { id: "describe", label: "설명하기" },
  { id: "send", label: "보내기" },
];

// Pure: one state string per step. Done wins over current so a finished step
// keeps its checkmark even after the flow moves on.
export function stepState(steps, current, done = []) {
  const doneIds = new Set(Array.isArray(done) ? done : []);
  return steps.map((step) => {
    if (doneIds.has(step.id)) return "done";
    return step.id === current ? "current" : "todo";
  });
}

export function mountSteps(container, { steps = DEFAULT_STEPS } = {}) {
  const nav = document.createElement("nav");
  nav.className = "fl-steps";
  nav.setAttribute("aria-label", "진행 단계");
  const list = document.createElement("ol");
  list.className = "fl-steps-list";
  const items = steps.map((step, index) => {
    const li = document.createElement("li");
    li.className = "fl-step";
    li.dataset.state = "todo";
    // The badge repeats what aria-current already says, so hide it from
    // screen readers to avoid a double announcement.
    const badge = document.createElement("span");
    badge.className = "fl-step-badge";
    badge.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.className = "fl-step-label";
    label.textContent = step.label;
    li.append(badge, label);
    list.append(li);
    return { li, badge, id: step.id, index };
  });
  nav.append(list);
  container.append(nav);

  const update = ({ current = null, done = [] } = {}) => {
    const states = stepState(steps, current, done);
    for (const item of items) {
      const state = states[item.index];
      item.li.dataset.state = state;
      if (item.id === current) item.li.setAttribute("aria-current", "step");
      else item.li.removeAttribute("aria-current");
      item.badge.textContent = state === "done" ? "✓" : String(item.index + 1);
    }
  };

  const destroy = () => {
    container.replaceChildren();
  };

  update({});
  return { update, destroy };
}
