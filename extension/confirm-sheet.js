// Bottom confirmation sheet shown before a card is sent ("보내기 전 확인").
// It recaps everything in plain sentences so the user can check the report
// with one glance, then either send or go back to edit.

// Pure: a duration spoken in plain Korean units, e.g. 90 -> "1분 30초".
export function formatSeconds(totalSeconds) {
  const seconds = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (!minutes) return `${rest}초`;
  return rest ? `${minutes}분 ${rest}초` : `${minutes}분`;
}

let sheetCount = 0;

export function openConfirmSheet(root, {
  heading: headingText = "이렇게 보내겠어요",
  title = "",
  summary = [],
  thumbnails = [],
  notes = "",
  recordingSeconds = 0,
  confirmLabel = "보내기",
  cancelLabel = "수정하러 가기",
  onConfirm,
  onCancel,
} = {}) {
  const previousFocus = document.activeElement;
  const headingId = `fl-sheet-heading-${++sheetCount}`;

  const overlay = document.createElement("div");
  overlay.className = "fl-sheet";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-labelledby", headingId);

  const card = document.createElement("section");
  card.className = "fl-sheet-card";

  const heading = document.createElement("h2");
  heading.id = headingId;
  heading.className = "fl-sheet-heading";
  heading.textContent = headingText;
  card.append(heading);

  if (String(title).trim()) {
    const reportTitle = document.createElement("p");
    reportTitle.className = "fl-sheet-report-title";
    reportTitle.textContent = title;
    card.append(reportTitle);
  }

  if (thumbnails.length) {
    const strip = document.createElement("div");
    strip.className = "fl-sheet-thumbs";
    thumbnails.forEach((dataUrl, index) => {
      const image = document.createElement("img");
      image.src = dataUrl;
      image.alt = `${index + 1}번 사진`;
      strip.append(image);
    });
    card.append(strip);
  }

  const sentences = (Array.isArray(summary) ? summary : []).filter((line) => String(line).trim());
  if (sentences.length) {
    const checks = document.createElement("ul");
    checks.className = "fl-sheet-checks";
    for (const sentence of sentences) {
      const row = document.createElement("li");
      const icon = document.createElement("span");
      icon.className = "fl-sheet-check-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = "✓";
      const text = document.createElement("span");
      text.textContent = sentence;
      row.append(icon, text);
      checks.append(row);
    }
    card.append(checks);
  }

  if (String(notes).trim()) {
    const quoted = document.createElement("blockquote");
    quoted.className = "fl-sheet-notes";
    quoted.textContent = notes;
    card.append(quoted);
  }

  if (recordingSeconds > 0) {
    const recording = document.createElement("p");
    recording.className = "fl-sheet-recording";
    recording.textContent = `화면 녹화도 함께 보냅니다 (${formatSeconds(recordingSeconds)})`;
    card.append(recording);
  }

  const actions = document.createElement("div");
  actions.className = "fl-sheet-actions";
  const confirmButton = document.createElement("button");
  confirmButton.type = "button";
  confirmButton.className = "fl-sheet-btn fl-sheet-btn-confirm";
  confirmButton.textContent = confirmLabel;
  const cancelButton = document.createElement("button");
  cancelButton.type = "button";
  cancelButton.className = "fl-sheet-btn fl-sheet-btn-cancel";
  cancelButton.textContent = cancelLabel;
  actions.append(confirmButton, cancelButton);
  card.append(actions);
  overlay.append(card);
  root.append(overlay);

  let closed = false;

  // Only the first close counts: later calls are no-ops, so onConfirm and
  // onCancel can never both fire.
  const close = (value) => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey, true);
    overlay.remove();
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    if (value) onConfirm?.(true);
    else onCancel?.(false);
  };

  // Only the two buttons are focusable inside the sheet, so Tab cycles
  // between them and never escapes into the covered panel content.
  const onKey = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close(false);
      return;
    }
    if (event.key !== "Tab") return;
    const buttons = [...overlay.querySelectorAll("button:not([disabled])")];
    if (!buttons.length) return;
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    const inside = overlay.contains(document.activeElement) ? document.activeElement : null;
    if (event.shiftKey) {
      if (!inside || inside === first) {
        event.preventDefault();
        last.focus();
      }
    } else if (!inside || inside === last) {
      event.preventDefault();
      first.focus();
    }
  };
  document.addEventListener("keydown", onKey, true);

  confirmButton.addEventListener("click", () => close(true));
  cancelButton.addEventListener("click", () => close(false));
  confirmButton.focus();

  return { close, el: overlay };
}
