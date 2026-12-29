// A small W3C WebDriver client: just the calls the release tests need, over plain HTTP to
// tauri-driver, so the suite adds no dependency (ADR-0018).

const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";

export class Driver {
  /** `webviewOptions` (Windows) configure WebView2 through msedgedriver; `onStart` runs after each start. */
  constructor(url, { webviewOptions, onStart = () => {} } = {}) {
    this.url = url;
    this.session = null;
    this.webviewOptions = webviewOptions;
    this.onStart = onStart;
  }

  async call(method, path, body) {
    const response = await fetch(this.url + path, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch((error) => {
      // fetch says only "fetch failed"; the reason (a refused or reset connection) is its cause.
      const cause = error.cause?.code ?? error.cause?.message;
      throw new Error(`WebDriver ${method} ${path}: ${error.message}${cause ? ` (${cause})` : ""}`);
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || (data.value && data.value.error)) {
      const error = data.value || {};
      throw new Error(`WebDriver ${method} ${path}: ${error.error || response.status} ${error.message || ""}`.trim());
    }
    return data.value;
  }

  /** Starts the app given as `application` (an executable path). */
  async start(application) {
    const value = await this.call("POST", "/session", {
      capabilities: { alwaysMatch: { "tauri:options": { application, ...(this.webviewOptions ? { webviewOptions: this.webviewOptions } : {}) } } },
    });
    this.session = value.sessionId;
    this.onStart();
  }

  async quit() {
    if (!this.session) return;
    const id = this.session;
    this.session = null;
    await this.call("DELETE", `/session/${id}`).catch(() => {});
  }

  s(path) {
    return `/session/${this.session}${path}`;
  }

  /** Elements matching a CSS selector, or an XPath when the selector starts with "/" or "(". */
  async findAll(selector) {
    const xpath = selector.startsWith("/") || selector.startsWith("(");
    const found = await this.call("POST", this.s("/elements"), {
      using: xpath ? "xpath" : "css selector",
      value: selector,
    });
    return found.map((element) => element[ELEMENT]);
  }

  /** Waits until `selector` matches a displayed element and returns it. */
  async waitFor(selector, { timeout = 15_000 } = {}) {
    let last = "nothing matched";
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      for (const id of await this.findAll(selector).catch(() => [])) {
        const shown = await this.shown(id).catch((error) => error);
        if (shown === true) return id;
        last = shown === false ? "matched, but not shown" : `matched, but: ${shown.message}`;
      }
      await sleep(250);
    }
    throw new Error(`timed out after ${timeout / 1000} s waiting for ${selector} (${last})`);
  }

  /**
   * Whether the element is on screen, asked of the page: WebKitWebDriver's own "displayed" call
   * answers no for the sidebar's project buttons, which are visible and can be clicked.
   */
  shown(id) {
    return this.execute(
      `const element = arguments[0], box = element.getBoundingClientRect();
       return box.width > 0 && box.height > 0 && element.checkVisibility({ opacityProperty: true, visibilityProperty: true });`,
      { "element-6066-11e4-a52e-4f735466cecf": id },
    );
  }

  /**
   * Runs `act` on the element matching `selector`, found again if the page replaced it in
   * between (React can redraw a part of the window after `waitFor` found it, and WebDriver then
   * answers "stale element reference"). Up to three tries; any other error is thrown at once.
   */
  async onElement(selector, options, act) {
    for (let attempt = 1; ; attempt++) {
      const id = await this.waitFor(selector, options);
      try {
        return await act(id);
      } catch (error) {
        if (attempt >= 3 || !String(error.message).includes("stale element reference")) throw error;
        await sleep(100);
      }
    }
  }

  async click(selector, options) {
    await this.onElement(selector, options, (id) => this.call("POST", this.s(`/element/${id}/click`), {}));
  }

  /** A right-click on the element, as a person opens a context menu. */
  async contextClick(selector, options) {
    await this.onElement(selector, options, (id) => this.rightClick(id));
    await this.call("DELETE", this.s("/actions")).catch(() => {});
  }

  rightClick(id) {
    return this.call("POST", this.s("/actions"), {
      actions: [
        {
          type: "pointer",
          id: "mouse",
          parameters: { pointerType: "mouse" },
          actions: [
            { type: "pointerMove", origin: { [ELEMENT]: id }, x: 0, y: 0 },
            { type: "pointerDown", button: 2 },
            { type: "pointerUp", button: 2 },
          ],
        },
      ],
    });
  }

  async type(selector, text, options) {
    await this.onElement(selector, options, async (id) => {
      await this.call("POST", this.s(`/element/${id}/clear`), {}).catch(() => {});
      await this.call("POST", this.s(`/element/${id}/value`), { text });
    });
  }

  /** Types into a box that opened with its text selected, replacing it. No clear first: that
   * takes the focus away, which saves and closes an in-place editor. */
  async typeOver(selector, text, options) {
    await this.onElement(selector, options, (id) => this.call("POST", this.s(`/element/${id}/value`), { text }));
  }

  /** Runs `script` in the window (`arguments[0]`… are `args`) and returns its result. */
  async execute(script, ...args) {
    return this.call("POST", this.s("/execute/sync"), { script, args });
  }

  /**
   * Chooses the option with `value` in the <select> matching the CSS selector: by clicking the
   * option, as WebDriver specifies; if the driver does not select it that way, by setting it and
   * sending the change event a person's choice sends.
   */
  async select(css, value) {
    await this.click(`${css} option[value=${JSON.stringify(value)}]`).catch(() => {});
    const chosen = await this.execute("return document.querySelector(arguments[0])?.value;", css);
    if (chosen === value) return;
    await this.execute(
      `const select = document.querySelector(arguments[0]);
       Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, arguments[1]);
       select.dispatchEvent(new Event("change", { bubbles: true }));`,
      css,
      value,
    );
  }

  /** The visible text of the whole window. */
  async pageText() {
    return this.call("POST", this.s("/execute/sync"), {
      script: "return document.body.innerText;",
      args: [],
    });
  }

  /** Waits until the window's text contains `text`; runs of spaces and line breaks count as one space. */
  async waitForText(text, { timeout = 15_000 } = {}) {
    const wanted = squash(text);
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const seen = squash(await this.pageText().catch(() => ""));
      if (seen.includes(wanted)) return;
      await sleep(250);
    }
    throw new Error(`timed out after ${timeout / 1000} s waiting for the text "${text}"`);
  }

  /** The text of the first element matching a CSS selector, shown or not ("" when none). */
  async textOf(css) {
    return this.call("POST", this.s("/execute/sync"), {
      script: "const e = document.querySelector(arguments[0]); return e ? e.textContent : '';",
      args: [css],
    });
  }

  /** Closes the window through WebDriver. Unlike the close button, this skips the app's close
   * request, and WebKitWebDriver then kills the app; support.mjs's quitApp closes it normally. */
  async closeWindow() {
    await this.call("DELETE", this.s("/window"));
  }

  /** A PNG of the window, as bytes. */
  async screenshot() {
    return Buffer.from(await this.call("GET", this.s("/screenshot")), "base64");
  }
}

function squash(text) {
  return String(text).replace(/\s+/g, " ");
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** XPath for a button whose visible text is exactly `label`. */
export function button(label) {
  return `//button[normalize-space()=${xpathString(label)}]`;
}

/** XPath for a tab whose visible text is exactly `label`. */
export function tab(label) {
  return `//*[@role='tab' and normalize-space()=${xpathString(label)}]`;
}

function xpathString(text) {
  return text.includes("'") ? `"${text}"` : `'${text}'`;
}
