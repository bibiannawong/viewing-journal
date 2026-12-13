"""Browser run-through of the GitHub Pages app against the imitation Apps Script back end.
   node apps-script/test/dev-server.js 8787 &   then   python3 apps-script/test/e2e.py http://localhost:8787 backup.json out/
"""
import sys, json, time, urllib.request, pathlib
from playwright.sync_api import sync_playwright, expect

BASE, BACKUP, OUT = sys.argv[1], sys.argv[2], pathlib.Path(sys.argv[3])
OUT.mkdir(parents=True, exist_ok=True)
get = lambda p: urllib.request.urlopen(BASE + p).read().decode()
errors = []
step_n = [0]

def shot(page, name):
    step_n[0] += 1
    page.screenshot(path=str(OUT / f"{step_n[0]:02d}-{name}.png"))

def watch_console(page, label):
    page.on("console", lambda m: m.type == "error" and errors.append(f"[{label}] {m.text}"))
    page.on("pageerror", lambda e: errors.append(f"[{label}] pageerror {e}"))

def sign_in(page):
    page.goto(BASE + "/")
    page.fill("input[name=email]", "owner@example.com")
    page.click("button[type=submit]")
    page.wait_for_selector("input[name=code]")
    code = ""
    for _ in range(20):
        code = get("/test/code")
        if code: break
        time.sleep(0.2)
    page.fill("input[name=code]", code)  # 6 digits submits by itself
    page.wait_for_selector("#app:not([hidden])", timeout=20000)

def wait_saved(page, timeout=60):
    t0 = time.time()
    while time.time() - t0 < timeout:
        txt = page.eval_on_selector("#sync", "e => e.textContent")
        if txt == "Saved": return
        time.sleep(0.3)
    raise AssertionError("never finished saving: " + txt)

def sheet_rows(t): return json.loads(get(f"/test/sheet?t={t}"))["rows"]

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    phone = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    a = phone.new_page(); watch_console(a, "phone")

    # 1. Sign in with an emailed code
    a.goto(BASE + "/")
    a.wait_for_selector("input[name=email]")
    shot(a, "signin")
    sign_in(a)
    a.wait_for_selector("h1")
    shot(a, "home-empty")

    # 2. Migrate: import the backup exported from the old app
    a.goto(BASE + "/#/data")
    a.set_input_files("#jfile", BACKUP)
    a.wait_for_selector("#jcommit")
    preview = a.inner_text("#jpv")
    assert "2616 new watches" in preview, preview
    shot(a, "import-preview")
    t0 = time.time()
    a.click("#jcommit")
    a.wait_for_selector("text=Restored")
    print(f"import applied locally in {time.time() - t0:.1f}s")
    t0 = time.time()
    for _ in range(200):
        if sheet_rows("Watches") == 2616: break
        time.sleep(0.3)
    print(f"all watches in the Sheet after {time.time() - t0:.1f}s")
    assert sheet_rows("Watches") == 2616, sheet_rows("Watches")
    assert sheet_rows("Titles") == 305
    a.set_viewport_size({"width": 1200, "height": 900}); wait_saved(a); a.set_viewport_size({"width": 390, "height": 844})

    # 3. Screens
    a.goto(BASE + "/#/")
    a.wait_for_selector(".page-head h1")
    a.wait_for_timeout(1500)
    shot(a, "home")
    home = a.inner_text("#view")
    a.goto(BASE + "/#/history")
    a.wait_for_selector(".stub")
    shot(a, "history")
    a.fill("input[type=search]", "Chalamet") if a.query_selector("input[type=search]") else None
    a.wait_for_timeout(800)
    shot(a, "history-search-person")
    a.goto(BASE + "/#/recap")
    a.wait_for_selector(".tiles, .tile", timeout=15000)
    shot(a, "recap")
    a.goto(BASE + "/#/lists")
    a.wait_for_selector("text=Hong Kong classics")
    shot(a, "lists")

    # 4. Log a watch through the catalogue (TMDB via the Apps Script proxy)
    a.goto(BASE + "/#/")
    a.click(".log-fab")
    a.fill("#q", "arrival")
    a.wait_for_selector("#results [data-i]", timeout=15000)
    shot(a, "search-results")
    a.click("#results [data-i]")
    a.wait_for_selector("#lf")
    a.click("#ratings button[data-r='9']")
    a.fill("#notes", "Rewatched with subtitles")
    shot(a, "log-sheet")
    a.click("#lf button[type=submit]")
    a.wait_for_selector("text=Logged Arrival")
    for _ in range(50):
        if sheet_rows("Watches") == 2617: break
        time.sleep(0.2)
    assert sheet_rows("Watches") == 2617

    # 5. Title page and person page
    a.goto(BASE + "/#/title/tmdb%3Atv%3A95396")
    a.wait_for_selector("text=Severance")
    a.wait_for_timeout(1500)
    shot(a, "title-severance")
    a.goto(BASE + "/#/person/tmdb%3A137427")
    a.wait_for_selector("text=Denis Villeneuve")
    a.wait_for_timeout(800)
    shot(a, "person")

    # 6. Second device (desktop): first load pulls everything
    desk = browser.new_context(viewport={"width": 1280, "height": 860})
    b = desk.new_page(); watch_console(b, "desktop")
    t0 = time.time()
    sign_in(b)
    b.wait_for_selector(".page-head h1")
    print(f"desktop first load (full download) {time.time() - t0:.1f}s")
    b.wait_for_timeout(2500)
    shot(b, "desktop-home")
    b.goto(BASE + "/#/history")
    b.wait_for_selector(".stub")
    first = b.inner_text(".stub >> nth=0")
    assert "Arrival" in first, first
    # Edit on desktop, see it on the phone
    b.click(".stub >> nth=0")
    b.wait_for_selector("#lf")
    b.fill("#notes", "Edited on the Mac")
    b.click("#lf button[type=submit]")
    b.wait_for_selector("text=Saved")
    wait_saved(b)
    a.goto(BASE + "/#/data")
    a.click("#syncnow")
    a.wait_for_timeout(1500)
    a.goto(BASE + "/#/history")
    a.wait_for_selector(".stub")
    a.click(".stub >> nth=0")
    a.wait_for_selector("#notes")
    assert a.input_value("#notes") == "Edited on the Mac", a.input_value("#notes")
    a.keyboard.press("Escape")

    # 7. Offline on the phone: log, it waits, then saves when back online
    get("/test/offline?on=1")
    a.goto(BASE + "/#/")
    a.wait_for_selector(".page-head h1")
    a.click(".log-fab")
    a.fill("#q", "Infernal")
    # Search needs the catalogue: offline it offers "Add myself"; use the saved title from History instead.
    a.wait_for_timeout(1200)
    a.keyboard.press("Escape")
    a.goto(BASE + "/#/history")
    a.wait_for_selector(".stub")
    a.click(".stub >> nth=0")
    a.wait_for_selector("[data-rewatch]")
    a.click("[data-rewatch]")
    a.wait_for_selector("#lf")
    a.click("#lf button[type=submit]")
    a.wait_for_timeout(1500)
    status = a.eval_on_selector("#sync", "e => e.textContent")
    print("offline status:", status)
    assert "waiting" in status, status
    shot(a, "offline-waiting")
    get("/test/offline?on=0")
    a.evaluate("window.dispatchEvent(new Event('online'))")
    for _ in range(60):
        if sheet_rows("Watches") == 2618: break
        time.sleep(0.3)
    assert sheet_rows("Watches") == 2618

    # 8. Reopen the phone app: it opens from the device copy before any network reply
    get("/test/offline?on=1")
    t0 = time.time()
    a.reload()
    a.wait_for_selector(".stub, .page-head h1", timeout=10000)
    print(f"reopen while offline: {time.time() - t0:.2f}s")
    shot(a, "reopen-offline")
    get("/test/offline?on=0")

    # 9. Delete on the phone, gone on the desktop
    a.goto(BASE + "/#/history")
    a.wait_for_selector(".stub")
    before = b.evaluate("1")
    a.click(".stub >> nth=0")
    a.wait_for_selector("[data-del]")
    a.click("[data-del]")
    a.wait_for_selector("[data-yes]") if a.query_selector("[data-yes]") else None
    if a.query_selector("[data-yes]"): a.click("[data-yes]")
    a.wait_for_selector("text=Watch deleted")
    a.set_viewport_size({"width": 1200, "height": 900}); wait_saved(a); a.set_viewport_size({"width": 390, "height": 844})
    b.goto(BASE + "/#/data")
    b.click("#syncnow")
    b.wait_for_timeout(1500)
    b.goto(BASE + "/#/history")
    b.wait_for_selector(".stub")
    total_b = b.evaluate("import('./js/api.js').then(m => m.api.watches({limit: 1})).then(r => r.total)")
    print("desktop total after delete:", total_b)
    assert total_b == 2617, total_b

    # 10. Export still works and matches
    a.goto(BASE + "/#/data")
    with a.expect_download() as dl:
        a.click("#export")
    data = json.loads(pathlib.Path(dl.value.path()).read_text())
    assert len(data["watches"]) == 2617 and len(data["titles"]) == 305, (len(data["watches"]), len(data["titles"]))
    shot(a, "data")

    # 11. Sign out wipes the device
    a.click("#logout")
    a.wait_for_selector("input[name=email]")
    left = a.evaluate("new Promise(r => { const q = indexedDB.open('viewing-journal'); q.onsuccess = () => { const t = q.result.transaction('rec').objectStore('rec').count(); t.onsuccess = () => r(t.result); }; })")
    assert left == 0, left
    print("tmdb fetches made by the back end:", get("/test/fetches"))
    browser.close()

bad = [e for e in errors if "Failed to load resource" not in e and "ERR_NAME_NOT_RESOLVED" not in e and "net::" not in e]
print("console errors:", json.dumps(bad, indent=1) if bad else "none")
print("ALL STEPS PASSED")
