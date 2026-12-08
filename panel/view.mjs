const APP_CARD_MIME = "application/x-langboard-app-card";

function extractHost(rawUrl) {
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return rawUrl || "";
  }
}

function buildFeedbackMarkdown(item, ko) {
  const lines = [
    ko ? "### Tweezer 웹사이트 요소 피드백" : "### Tweezer Element Feedback",
    `- **${ko ? "대상 URL" : "Target URL"}**: ${item.url}`,
    `- **${ko ? "선택 요소" : "Selector"}**: \`${item.selector}\``,
  ];
  if (item.elementText) {
    lines.push(`- **${ko ? "요소 텍스트" : "Element text"}**: ${item.elementText}`);
  }
  if (item.capturedAt) {
    lines.push(`- **${ko ? "캡처 시각" : "Captured at"}**: ${item.capturedAt}`);
  }
  if (item.note) {
    lines.push("", ko ? "#### 요청 사항" : "#### Notes", item.note);
  }
  return lines.join("\n");
}

function requestHostCreateCard({ title, description }) {
  return new Promise((resolve, reject) => {
    const requestId = `twz-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const timer = setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(new Error("Host card creation timed out"));
    }, 15000);

    function onMessage(event) {
      const msg = event.data;
      if (!msg || typeof msg !== "object" || msg.type !== "langboard:panel:create-card:result" || msg.requestId !== requestId) {
        return;
      }
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      if (msg.ok && msg.card) {
        resolve(msg.card);
      } else {
        reject(new Error(typeof msg.error === "string" ? msg.error : "Failed to create card"));
      }
    }

    window.addEventListener("message", onMessage);
    window.parent.postMessage({ type: "langboard:panel:create-card", requestId, title, description }, "*");
  });
}

export function createPanel(widgets, session) {
  const { React, Button, Badge, Input } = widgets;
  const h = React.createElement;
  const ko = String(session.context?.language || "ko").startsWith("ko");
  const text = (en, kr) => (ko ? kr : en);
  const appKey = session.context?.app_key || "tweezer";

  function loadInitialCaptures() {
    const saved = session.state?.captures;
    if (!Array.isArray(saved)) return [];
    return saved.filter((item) => item && typeof item === "object" && typeof item.id === "string" && typeof item.title === "string");
  }

  function Panel() {
    const [url, setUrl] = React.useState(typeof session.state?.draftUrl === "string" ? session.state.draftUrl : "");
    const [selector, setSelector] = React.useState(typeof session.state?.draftSelector === "string" ? session.state.draftSelector : "");
    const [title, setTitle] = React.useState(typeof session.state?.draftTitle === "string" ? session.state.draftTitle : "");
    const [elementText, setElementText] = React.useState(typeof session.state?.draftElementText === "string" ? session.state.draftElementText : "");
    const [note, setNote] = React.useState(typeof session.state?.draftNote === "string" ? session.state.draftNote : "");
    const [captures, setCaptures] = React.useState(loadInitialCaptures);
    const [busyId, setBusyId] = React.useState("");
    const [feedback, setFeedback] = React.useState({ kind: "", message: "" });

    function persist(nextCaptures, draft = {}) {
      session.saveState({
        captures: nextCaptures,
        draftUrl: draft.url ?? url,
        draftSelector: draft.selector ?? selector,
        draftTitle: draft.title ?? title,
        draftElementText: draft.elementText ?? elementText,
        draftNote: draft.note ?? note,
      });
    }

    function buildCaptureFromForm() {
      const cleanUrl = url.trim();
      const cleanSelector = selector.trim();
      if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) {
        setFeedback({ kind: "error", message: text("Enter a valid http(s) URL.", "올바른 http(s) 웹사이트 주소를 입력하세요.") });
        return null;
      }
      if (!cleanSelector) {
        setFeedback({ kind: "error", message: text("Enter the captured CSS selector or element.", "선택한 요소의 CSS 셀렉터 또는 태그를 입력하세요.") });
        return null;
      }
      const host = extractHost(cleanUrl);
      const cleanTitle = title.trim() || `[${host}] ${cleanSelector}`;
      return {
        id: `cap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        url: cleanUrl,
        host,
        selector: cleanSelector,
        title: cleanTitle,
        elementText: elementText.trim(),
        note: note.trim(),
        capturedAt: new Date().toISOString(),
        cardUid: "",
      };
    }

    function clearDraft(nextCaptures) {
      setUrl("");
      setSelector("");
      setTitle("");
      setElementText("");
      setNote("");
      persist(nextCaptures, { url: "", selector: "", title: "", elementText: "", note: "" });
    }

    function handleQueueCapture() {
      const entry = buildCaptureFromForm();
      if (!entry) return;
      const next = [entry, ...captures].slice(0, 20);
      setCaptures(next);
      clearDraft(next);
      setFeedback({
        kind: "ok",
        message: text(
          "Added to capture queue. Drag the card onto a Kanban column or click Create.",
          "캡처 큐에 추가했습니다. 카드를 옆 칸반 컬럼으로 드래그하거나 바로 생성하세요."
        ),
      });
    }

    async function createBoardCardForItem(item, listSnapshot) {
      setBusyId(item.id);
      setFeedback({ kind: "", message: "" });
      try {
        const description = buildFeedbackMarkdown(item, ko);
        const created = await requestHostCreateCard({ title: item.title, description });
        const next = listSnapshot.map((entry) => (entry.id === item.id ? { ...entry, cardUid: created.uid } : entry));
        setCaptures(next);
        persist(next);
        setFeedback({
          kind: "ok",
          message: text(`App card created on board (${created.uid}).`, `보드에 앱 소유 카드가 생성되었습니다.`),
        });
      } catch (error) {
        setFeedback({
          kind: "error",
          message: error instanceof Error ? error.message : text("Failed to create card.", "카드 생성에 실패했습니다."),
        });
      } finally {
        setBusyId("");
      }
    }

    async function handleCreateNow(event) {
      event.preventDefault();
      const entry = buildCaptureFromForm();
      if (!entry) return;
      const next = [entry, ...captures].slice(0, 20);
      setCaptures(next);
      clearDraft(next);
      await createBoardCardForItem(entry, next);
    }

    function handleRemove(id) {
      const next = captures.filter((entry) => entry.id !== id);
      setCaptures(next);
      persist(next);
    }

    return h(
      "main",
      { className: "flex flex-col gap-3.5 p-3.5 text-foreground" },
      h(
        "header",
        { className: "flex items-start justify-between gap-2 border-b border-border/60 pb-3" },
        h(
          "div",
          { className: "min-w-0 space-y-0.5" },
          h(
            "div",
            { className: "flex items-center gap-2" },
            h("h1", { className: "text-base font-semibold tracking-tight" }, "Tweezer"),
            h(
              Badge,
              { variant: "secondary", className: "border border-primary/30 bg-primary/10 px-1.5 py-0 text-[10px] font-medium text-primary" },
              appKey
            )
          ),
          h(
            "p",
            { className: "text-xs text-muted-foreground" },
            text(
              "Capture any webpage element and drop it onto a Kanban column as an app-owned card.",
              "웹사이트 요소를 캡처해 보드 컬럼으로 드래그하거나 앱 소유 카드로 바로 등록합니다."
            )
          )
        )
      ),

      h(
        "form",
        { onSubmit: handleCreateNow, className: "flex flex-col gap-2.5 rounded-xl border border-border/60 bg-muted/25 p-3" },
        h(
          "label",
          { className: "flex flex-col gap-1 text-[11px] font-medium text-muted-foreground" },
          text("Target website URL", "대상 사이트 URL"),
          h(Input, {
            type: "url",
            name: "url",
            value: url,
            onChange: (e) => {
              setUrl(e.target.value);
              persist(captures, { url: e.target.value });
            },
            placeholder: "https://example.com",
            className: "h-8 w-full text-xs",
            required: true,
          })
        ),
        h(
          "div",
          { className: "grid grid-cols-1 gap-2 sm:grid-cols-2" },
          h(
            "label",
            { className: "flex flex-col gap-1 text-[11px] font-medium text-muted-foreground" },
            text("Selected element (CSS selector)", "선택한 요소 (CSS 셀렉터)"),
            h(Input, {
              type: "text",
              name: "selector",
              value: selector,
              onChange: (e) => {
                setSelector(e.target.value);
                persist(captures, { selector: e.target.value });
              },
              placeholder: "main > h1",
              className: "h-8 w-full font-mono text-xs",
              required: true,
            })
          ),
          h(
            "label",
            { className: "flex flex-col gap-1 text-[11px] font-medium text-muted-foreground" },
            text("Element text snippet", "요소 텍스트 (선택)"),
            h(Input, {
              type: "text",
              name: "elementText",
              value: elementText,
              onChange: (e) => {
                setElementText(e.target.value);
                persist(captures, { elementText: e.target.value });
              },
              placeholder: text("Captured label or heading", "캡처된 버튼/제목 텍스트"),
              className: "h-8 w-full text-xs",
            })
          )
        ),
        h(
          "label",
          { className: "flex flex-col gap-1 text-[11px] font-medium text-muted-foreground" },
          text("Card title", "카드 제목"),
          h(Input, {
            type: "text",
            name: "title",
            value: title,
            onChange: (e) => {
              setTitle(e.target.value);
              persist(captures, { title: e.target.value });
            },
            placeholder: text("e.g. Fix hero heading spacing", "예: 메인 히어로 제목 간격 수정"),
            className: "h-8 w-full text-xs",
          })
        ),
        h(
          "label",
          { className: "flex flex-col gap-1 text-[11px] font-medium text-muted-foreground" },
          text("Feedback / notes", "요청 사항 / 메모"),
          h("textarea", {
            name: "note",
            rows: 2,
            value: note,
            onChange: (e) => {
              setNote(e.target.value);
              persist(captures, { note: e.target.value });
            },
            placeholder: text("Describe the visual or functional issue…", "수정할 UI나 동작을 간단히 적어주세요…"),
            className: "w-full resize-y rounded-lg border border-border/70 bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-primary",
          })
        ),
        h(
          "div",
          { className: "flex items-center gap-2 pt-0.5" },
          h(
            Button,
            { type: "submit", size: "sm", disabled: Boolean(busyId), className: "flex-1 text-xs" },
            busyId ? text("Creating…", "생성 중…") : text("Create app card", "보드에 앱 카드 생성")
          ),
          h(
            Button,
            { type: "button", size: "sm", variant: "outline", onClick: handleQueueCapture, className: "shrink-0 text-xs" },
            text("Add to queue", "큐에 담기")
          )
        )
      ),

      feedback.message &&
        h(
          "p",
          {
            role: feedback.kind === "error" ? "alert" : "status",
            className:
              feedback.kind === "error"
                ? "rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                : "rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300",
          },
          feedback.message
        ),

      h(
        "section",
        { className: "flex flex-col gap-2" },
        h(
          "div",
          { className: "flex items-center justify-between text-xs" },
          h("span", { className: "font-semibold text-foreground/90" }, text("Captured element cards", "캡처된 요소 카드")),
          h("span", { className: "text-[11px] text-muted-foreground" }, `${captures.length}`)
        ),
        !captures.length
          ? h(
              "p",
              { className: "rounded-xl border border-dashed border-border/70 bg-card/30 px-4 py-6 text-center text-xs text-muted-foreground" },
              text("No captured elements yet. Capture a site above to drag onto the board.", "아직 캡처된 요소가 없습니다. 위 폼에서 사이트 요소를 기록하면 카드로 드래그할 수 있습니다.")
            )
          : h(
              "ul",
              { className: "flex flex-col gap-2.5" },
              ...captures.map((item) => {
                const description = buildFeedbackMarkdown(item, ko);
                const isBusy = busyId === item.id;
                return h(
                  "li",
                  {
                    key: item.id,
                    draggable: true,
                    title: text("Drag to Kanban board to create an app-owned card", "칸반 보드로 드래그하여 앱 소유 카드로 생성"),
                    onDragStart: (e) => {
                      if (!e.dataTransfer) return;
                      e.dataTransfer.effectAllowed = "copy";
                      e.dataTransfer.setData(APP_CARD_MIME, JSON.stringify({ app_key: appKey, title: item.title, description }));
                      e.dataTransfer.setData("text/plain", item.title);
                    },
                    className: "group relative flex cursor-grab flex-col gap-2 rounded-xl border border-border/70 bg-card/85 p-3 shadow-sm transition-all hover:border-primary/50 hover:bg-card active:cursor-grabbing",
                  },
                  h(
                    "div",
                    { className: "flex items-start justify-between gap-2" },
                    h(
                      "div",
                      { className: "flex min-w-0 items-center gap-2" },
                      h("span", { className: "select-none text-xs leading-none text-muted-foreground/60 group-hover:text-muted-foreground", "aria-hidden": "true" }, "⋮⋮"),
                      h("span", { className: "size-2 shrink-0 rounded-full bg-violet-400", "aria-hidden": "true" }),
                      h("strong", { className: "truncate text-xs font-semibold text-foreground" }, item.title)
                    ),
                    item.cardUid
                      ? h(
                          Badge,
                          { variant: "secondary", className: "shrink-0 border border-emerald-500/35 bg-emerald-500/15 px-1.5 py-0 text-[10px] font-medium text-emerald-300" },
                          text("Created", "생성됨")
                        )
                      : h(
                          Badge,
                          { variant: "secondary", className: "shrink-0 border border-violet-500/35 bg-violet-500/15 px-1.5 py-0 text-[10px] font-medium text-violet-300" },
                          text("Ready", "대기")
                        )
                  ),
                  h(
                    "div",
                    { className: "flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground" },
                    h("span", { className: "rounded-md border border-border/60 bg-muted/50 px-1.5 py-0.5 font-medium text-foreground/80" }, item.host || item.url),
                    h("code", { className: "max-w-full truncate rounded-md bg-muted/70 px-1.5 py-0.5 font-mono text-[11px] text-foreground/85" }, item.selector)
                  ),
                  item.note && h("p", { className: "line-clamp-2 text-[11px] text-muted-foreground" }, item.note),
                  h(
                    "div",
                    { className: "flex items-center justify-between gap-2 border-t border-border/40 pt-2 text-[11px]" },
                    h(
                      "span",
                      { className: "text-[10px] font-medium text-primary/80" },
                      text("Drag to board →", "보드로 드래그 →")
                    ),
                    h(
                      "div",
                      { className: "flex items-center gap-1.5" },
                      !item.cardUid &&
                        h(
                          Button,
                          {
                            type: "button",
                            size: "sm",
                            variant: "outline",
                            disabled: isBusy,
                            className: "h-6 px-2 text-[11px]",
                            onClick: () => void createBoardCardForItem(item, captures),
                          },
                          isBusy ? text("Creating…", "생성 중…") : text("Create", "보드에 생성")
                        ),
                      h(
                        "button",
                        {
                          type: "button",
                          "aria-label": text("Remove capture", "캡처 삭제"),
                          onClick: () => handleRemove(item.id),
                          className: "rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground",
                        },
                        "×"
                      )
                    )
                  )
                );
              })
            )
      ),

      h(
        "details",
        { className: "rounded-xl border border-border/50 bg-muted/15 px-3 py-2 text-xs text-muted-foreground" },
        h("summary", { className: "cursor-pointer font-medium text-foreground/80" }, text("Chrome extension companion", "Chrome 확장 연동 안내")),
        h(
          "p",
          { className: "mt-1.5 leading-relaxed" },
          text(
            "Install the Tweezer Chrome MV3 extension to capture full-page screenshots and WebM interaction recordings directly from any tab.",
            "Tweezer Chrome MV3 확장을 설치하면 임의의 웹 탭에서 전체 화면 스크린샷과 WebM 인터랙션 녹화를 자동으로 카드에 첨부할 수 있습니다."
          )
        )
      )
    );
  }

  return Panel;
}
