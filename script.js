(() => {
  const THEME_KEY = "siscoma-theme";
  const THEME_META = { light: "#071b3d", dark: "#0f1a2e" };
  const colorQuery = window.matchMedia
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;

  // Guard localStorage for strict file:// or sandboxed browser environments.
  function readStoredTheme() {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      return saved === "light" || saved === "dark" ? saved : null;
    } catch (_) {
      return null;
    }
  }

  function writeStoredTheme(theme) {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch (_) {
      // Ignore storage write failures; active session theme remains applied in DOM.
    }
  }

  function getSystemTheme() {
    return colorQuery && colorQuery.matches ? "dark" : "light";
  }

  function syncThemeControls(theme) {
    const toggle = document.getElementById("themeToggle");
    const label = document.getElementById("themeLabel");
    if (!toggle || !label) return;
    const isDark = theme === "dark";
    toggle.setAttribute("aria-pressed", String(isDark));
    toggle.setAttribute(
      "aria-label",
      isDark ? "Aktifkan mode terang" : "Aktifkan mode gelap",
    );
    label.textContent = isDark ? "Dark" : "Light";
  }

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", THEME_META[theme]);
    syncThemeControls(theme);
  }

  // Apply before first paint to prevent a light/dark flash on manual overrides.
  let currentTheme = readStoredTheme() || getSystemTheme();
  applyTheme(currentTheme);

  function formatClock(totalSeconds) {
    const whole = Math.floor(Math.max(0, totalSeconds));
    const mins = String(Math.floor(whole / 60)).padStart(2, "0");
    const secs = String(whole % 60).padStart(2, "0");
    return `${mins}:${secs}`;
  }

  function initApp() {
    const $ = (id) => document.getElementById(id);

    syncThemeControls(currentTheme);

    const toggleBtn = $("themeToggle");
    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        currentTheme = currentTheme === "dark" ? "light" : "dark";
        writeStoredTheme(currentTheme);
        applyTheme(currentTheme);
      });
    }

    if (colorQuery) {
      const handleSystemChange = (event) => {
        if (readStoredTheme()) return;
        currentTheme = event.matches ? "dark" : "light";
        applyTheme(currentTheme);
      };
      if (colorQuery.addEventListener) {
        colorQuery.addEventListener("change", handleSystemChange);
      } else if (colorQuery.addListener) {
        colorQuery.addListener(handleSystemChange);
      }
    }

    const paths = [
      [
        [145, 125],
        [790, 125],
        [855, 190],
        [855, 405],
        [795, 465],
        [650, 465],
        [650, 590],
        [145, 590],
        [105, 550],
        [105, 170],
        [145, 125],
      ],
      [
        [105, 285],
        [145, 285],
        [540, 285],
        [540, 465],
        [145, 465],
        [105, 430],
        [105, 285],
      ],
      [
        [105, 430],
        [145, 430],
        [540, 430],
        [540, 590],
        [145, 590],
        [105, 550],
        [105, 430],
      ],
    ];
    const lengths = paths.map((path) =>
      path
        .slice(1)
        .map((p, i) => Math.hypot(p[0] - path[i][0], p[1] - path[i][1])),
    );
    const totals = lengths.map((a) => a.reduce((x, y) => x + y, 0));
    const offsets = [0, totals[1] * 0.43, totals[2] * 0.62];
    const labels = ["Top Track", "Middle Track", "Bottom Track"];

    let running = false;
    let last = 0;
    let elapsed = 0;
    let speed = 60;
    let raf = 0;
    let filter = "all";

    function point(index, time) {
      let d = ((time * 34 * speed) / 60 + offsets[index]) % totals[index];
      for (let j = 0; j < lengths[index].length; j++) {
        const len = lengths[index][j];
        if (d <= len) {
          const f = d / len;
          const a = paths[index][j];
          const b = paths[index][j + 1];
          return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
        }
        d -= len;
      }
      return paths[index][0];
    }

    function addLog(message) {
      const logs = $("logs");
      const li = document.createElement("li");
      const dot = document.createElement("span");
      dot.className = "check";
      dot.setAttribute("aria-hidden", "true");
      const text = document.createElement("span");
      text.textContent = message;
      li.append(dot, text);
      logs.prepend(li);
      while (logs.children.length > 7) logs.lastElementChild.remove();
    }

    function update() {
      const stateKey = running ? "running" : "standby";
      for (let i = 0; i < 3; i++) {
        const p = point(i, elapsed);
        const el = $("agv" + (i + 1));
        el.setAttribute("transform", `translate(${p[0]} ${p[1]})`);
        el.classList.toggle(
          "is-hidden",
          filter !== "all" && filter !== String(i + 1),
        );

        const stateEl = $("state" + (i + 1));
        stateEl.textContent = running ? "Running" : "Standby";
        stateEl.dataset.state = stateKey;

        $("pos" + (i + 1)).textContent = running ? "(Berjalan)" : "(Berhenti)";
        $("xy" + (i + 1)).textContent = labels[i];
      }

      $("runningCount").textContent = running ? "3" : "0";
      $("waitingCount").textContent = "0";
      $("alarmCount").textContent = "0";

      const systemState = $("systemState");
      systemState.textContent = running ? "SYSTEM RUNNING" : "STANDBY";
      systemState.dataset.state = stateKey;

      $("clock").textContent = formatClock(elapsed);
      $("startBtn").disabled = running;
      $("pauseBtn").disabled = !running;
    }

    function frame(ts) {
      if (!running) return;
      if (!last) last = ts;
      // Cap frame delta so tab backgrounding does not cause sudden AGV jumps.
      const dt = Math.min((ts - last) / 1000, 0.1);
      last = ts;
      elapsed += dt;
      update();
      raf = requestAnimationFrame(frame);
    }

    $("startBtn").addEventListener("click", () => {
      if (running) return;
      running = true;
      last = 0;
      addLog("Semua AGV mulai bergerak");
      update();
      raf = requestAnimationFrame(frame);
    });

    $("pauseBtn").addEventListener("click", () => {
      running = false;
      cancelAnimationFrame(raf);
      last = 0;
      addLog("Simulasi dijeda");
      update();
    });

    $("resetBtn").addEventListener("click", () => {
      running = false;
      cancelAnimationFrame(raf);
      elapsed = 0;
      last = 0;
      addLog("Simulasi di-reset ke posisi awal");
      update();
    });

    $("speed").addEventListener("input", (e) => {
      speed = Number(e.target.value);
      $("speedValue").textContent = `${speed}%`;
    });

    const filterBtns = document.querySelectorAll("[data-filter]");
    filterBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        filter = btn.dataset.filter;
        filterBtns.forEach((other) => {
          const active = other === btn;
          other.classList.toggle("active", active);
          other.setAttribute("aria-pressed", String(active));
        });
        update();
      });
    });

    update();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initApp);
  } else {
    initApp();
  }
})();
