// Quick phrase chips: one tap drops a ready-made sentence into the comment or
// request field, for users who find typing hard. Phrases come from friendly.js.
export function mountChips(container, { phrases = [], onPick = () => {}, label = "자주 쓰는 말" } = {}) {
  let list = Array.isArray(phrases) ? phrases.map(String) : [];
  let disabled = false;
  let group = null;

  const makeChip = (text) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "fl-chip";
    chip.textContent = text;
    chip.disabled = disabled;
    chip.addEventListener("click", () => {
      if (disabled) return;
      onPick(text);
    });
    return chip;
  };

  // An empty phrase list must leave nothing behind: no buttons, no group
  // role, so the layout and the accessibility tree stay clean.
  const render = () => {
    group?.remove();
    group = null;
    if (!list.length) return;
    group = document.createElement("div");
    group.className = "fl-chips";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", label);
    group.replaceChildren(...list.map(makeChip));
    container.append(group);
  };

  const setPhrases = (next) => {
    const pending = Array.isArray(next) ? next.map(String) : [];
    // Same list in the same order: keep the existing buttons so a focused
    // chip does not lose focus mid-conversation.
    const unchanged = pending.length === list.length && pending.every((item, index) => item === list[index]);
    if (unchanged) return;
    list = pending;
    render();
  };

  const setDisabled = (value) => {
    disabled = Boolean(value);
    if (!group) return;
    for (const chip of group.children) chip.disabled = disabled;
  };

  const destroy = () => {
    container.replaceChildren();
    group = null;
  };

  render();
  return { setPhrases, setDisabled, destroy };
}
