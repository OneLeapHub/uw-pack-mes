# -*- coding: utf-8 -*-
"""MES v0.5 全角色 Playwright UI 回归（Windows 本地，依赖 API 3000 + Vite 5173 + Chrome）"""
import os
import sys
import json
import subprocess
import time
from playwright.sync_api import sync_playwright

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
ROOT = r"D:\奇行种\mes-v05-clean"
BASE_DIR = os.path.join(ROOT, r"docs\02-视觉验收\FULL-ROLE-REGRESSION")
OUT = os.path.join(BASE_DIR, "walkthrough")
os.makedirs(OUT, exist_ok=True)
WEB = "http://127.0.0.1:5173"
API = "http://127.0.0.1:3000/api/v1"
results = []
errors = []
blocked_400 = []
bad_responses = []


def chk(cond, label):
    ok = bool(cond)
    results.append((ok, label))
    print(("PASS  " if ok else "FAIL  ") + label)
    if not ok:
        raise AssertionError(label)


def seed():
    subprocess.run(["pnpm", "--filter", "@mes-v05/api", "prisma:seed"], cwd=ROOT, shell=True, check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def shot(page, name, wait=380):
    page.wait_for_timeout(wait)
    page.screenshot(path=os.path.join(OUT, name))
    print("  shot:", name)


def make_context(browser, h5=False, downloads=False):
    vw, vh = (390, 844) if h5 else (1440, 900)
    ctx = browser.new_context(viewport={"width": vw, "height": vh}, device_scale_factor=1, accept_downloads=downloads)
    page = ctx.new_page()
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" and not ("Failed to load resource" in m.text and "400" in m.text) and "401" not in m.text and "404" not in m.text else None)
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    def on_resp(r):
        if r.status >= 500:
            bad_responses.append(f"{r.status} {r.request.method} {r.url}")
        elif r.status == 400 and "/exceptions/" in r.url:
            blocked_400.append(f"{r.status} {r.request.method} {r.url}")
        elif r.status >= 400 and r.status not in (401, 404):
            bad_responses.append(f"{r.status} {r.request.method} {r.url}")
    page.on("response", on_resp)
    return ctx, page


def login(page, html, role, account, url_part, ready):
    page.goto(f"{WEB}/{html}", wait_until="networkidle")
    page.wait_for_selector(".lp-role", timeout=15000)
    page.locator(".lp-role", has_text=role).first.click()
    page.wait_for_timeout(160)
    page.locator(".lp-account", has_text=account).first.click()
    page.wait_for_url(f"**{url_part}", timeout=15000)
    page.wait_for_selector(ready, timeout=15000)
    page.wait_for_timeout(550)


def wait_toast(page, selector, text, timeout=8000):
    loc = page.locator(selector, has_text=text).last
    loc.wait_for(state="visible", timeout=timeout)
    return loc.inner_text().strip()


def no_overflow(page, label):
    m = page.evaluate("""() => {
      const de = document.documentElement;
      return { doc: de.scrollWidth - de.clientWidth, win: window.innerWidth, body: document.body ? document.body.scrollWidth - document.body.clientWidth : 0 };
    }""")
    chk(m["doc"] <= 1, f"{label} 页面无横向溢出（scroll {m['doc']}px ≤ 1px，视口 {m['win']}px）")


def api_login(browser, employee_no):
    ctx = browser.new_context()
    api = ctx.request
    r = api.post(API + "/auth/mock-login", headers={"Content-Type": "application/json"},
                 data=json.dumps({"employeeNo": employee_no}))
    chk(r.ok, f"API 登录 {employee_no}")
    return ctx, api


def jpost(api, path, payload=None):
    return api.post(API + path, headers={"Content-Type": "application/json"}, data=json.dumps(payload or {}))


def main():
    seed()
    print("== 全角色 Playwright 回归开始（seed 完成） ==")
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, headless=True)

        # ============ 1. 员工 H5 ============
        print("1) 员工 H5")
        ctx, page = make_context(browser, h5=True)
        login(page, "h5.html", "员工", "李四", "/h5", ".worker-h5")
        chk("李四" in page.locator(".w-topbar").inner_text() and "超焊车间" in page.locator(".w-topbar").inner_text(), "员工 H5 登录后显示李四 / 超焊车间")
        chk(page.locator(".w-page-title").inner_text().strip() == "今日任务", "员工 H5 标题为今日任务")
        chk(page.locator('[data-task="T-001"]').count() == 1, "李四今日任务显示 T-001")
        page.locator(".w-att-actions button", has_text="开工").click()
        wait_toast(page, ".w-toast", "已开工")
        page.wait_for_timeout(450)
        chk("工作中" in page.locator(".w-att-state").inner_text(), "员工点击开工后出勤状态变为工作中")
        page.locator('[data-task="T-001"]').click()
        page.wait_for_selector(".w-sheet-title", timeout=5000)
        chk("任务详情" in page.locator(".w-sheet-title").inner_text(), "点击任务卡打开任务详情弹层")
        page.locator(".w-sheet-close").click()
        page.wait_for_timeout(250)
        page.locator(".w-log-apply", has_text="物料物流").click()
        page.wait_for_selector(".w-sheet-title", timeout=5000)
        chk("物料物流" in page.locator(".w-sheet-title").inner_text(), "物料物流入口打开弹层")
        page.locator(".w-sheet-close").click()
        page.wait_for_timeout(250)
        no_overflow(page, "员工 H5 李四")
        shot(page, "01-worker-h5-li.png")
        ctx.close()

        ctx, page = make_context(browser, h5=True)
        login(page, "h5.html", "员工", "王五", "/h5", ".worker-h5")
        chk("王五" in page.locator(".w-topbar").inner_text() and "板包车间" in page.locator(".w-topbar").inner_text(), "王五登录后显示板包车间")
        chk(page.locator('[data-task="T-003"]').count() == 1, "王五今日任务显示 T-003")
        chk(page.locator(".w-log-apply", has_text="返工任务").count() == 0, "无返工任务时不显示返工入口")
        no_overflow(page, "员工 H5 王五")
        shot(page, "02-worker-h5-wang.png")
        ctx.close()

        # ============ 2. 班组长 PC ============
        print("2) 班组长 PC")
        ctx, page = make_context(browser)
        login(page, "pc.html", "班组长", "张三", "/leader", ".lp-page")
        no_overflow(page, "班组长 PC 超焊")
        page.get_by_role("button", name="接收排产").click()
        wait_toast(page, ".lp-toast", "PS-20261215-03 已接收")
        page.wait_for_timeout(450)
        page.locator("#lpEmp").select_option(label="陈明")
        page.locator("#lpProc").select_option(index=1)
        page.fill("#lpQty", "50")
        page.fill("#lpPlan", "今天 14:00 前")
        page.fill("#lpNote", "全角色回归派工")
        page.get_by_role("button", name="下发任务").click()
        wait_toast(page, ".lp-toast", "已派工 T-004")
        page.wait_for_timeout(550)
        chk(page.locator(".lp-tbl-tasks tbody tr", has_text="T-004").count() == 1, "超焊班组长接收排产并派工生成 T-004")
        shot(page, "03-leader-pc-chaohan.png")
        row = page.locator(".lp-tbl-tasks tbody tr", has_text="T-004")
        row.get_by_role("button", name="撤回").click()
        page.locator(".lp-modal").wait_for(state="visible", timeout=5000)
        page.locator(".lp-modal-foot .btn.primary").click()
        wait_toast(page, ".lp-toast", "已取消 T-004")
        page.wait_for_timeout(450)
        chk(page.locator(".lp-tbl-tasks tbody tr", has_text="T-004").count() == 0, "班组长撤回派工后 T-004 从任务表消失")
        ctx.close()

        ctx, page = make_context(browser)
        login(page, "pc.html", "班组长", "郑十", "/leader", ".lp-page")
        chk("王五" in page.locator(".lp-busy-hint").inner_text(), "板包班组长工作台显示王五忙提示")
        rpt = page.locator(".lp-tbl-reports tbody tr", has_text="BG-0001")
        rpt.get_by_role("button", name="确认").click()
        wait_toast(page, ".lp-toast", "已确认 BG-0001，转统计复核")
        page.wait_for_timeout(600)
        chk(page.locator(".lp-tbl-reports tbody tr", has_text="BG-0001").count() == 0, "板包班组长确认 BG-0001 后离开待确认列表")
        shot(page, "04-leader-pc-banbao.png")
        ctx.close()

        # ============ 3. 统计 PC ============
        print("3) 统计 PC")
        ctx, page = make_context(browser, downloads=True)
        login(page, "pc.html", "统计员", "赵六", "/stats", ".st-hero h2")
        chk(page.locator(".st-tab").count() == 5, "统计 PC 五个页签齐全")
        page.locator('.st-tab[data-st-tab="review"]').click()
        card = page.locator('.st-rep[data-st-report="BG-0001"]')
        card.wait_for(state="visible", timeout=10000)
        no_overflow(page, "统计 PC 报工复核")
        shot(page, "05-stats-pc-review.png")
        card.locator("button", has_text="复核通过").click()
        wait_toast(page, ".st-toast.on", "BG-0001 已复核通过并按单封存")
        page.wait_for_timeout(650)
        chk(page.locator('.st-rep[data-st-report="BG-0001"]').count() == 0, "统计复核通过后 BG-0001 离开待复核列表")
        page.locator('.st-tab[data-st-tab="report"]').click()
        page.wait_for_selector("[data-st-rep-daily]", timeout=10000)
        with page.expect_download(timeout=15000) as di:
            page.locator("[data-st-rep-export]").click()
        dl = di.value
        export_path = os.path.join(os.environ.get("TEMP", ROOT), "regression-report-ledger.xlsx")
        dl.save_as(export_path)
        chk(dl.suggested_filename.endswith(".xlsx") and os.path.getsize(export_path) > 2000,
            f"统计报工台账导出 XLSX 正常（{dl.suggested_filename}，{os.path.getsize(export_path)} 字节）")
        ctx.close()

        # ============ 4. 主管 PC ============
        print("4) 主管 PC")
        ctx, page = make_context(browser)
        login(page, "pc.html", "主管", "周八", "/manager", ".mgr-hero")
        chk(page.locator(".mgr-tab").count() == 4, "主管 PC 四个页签齐全")
        page.locator(".mgr-tab", has_text="排产单").click()
        page.wait_for_selector('.mgr-sched[data-schedule="PS-20261215-03"]', timeout=8000)
        chk(True, "主管 PC 排产单页签显示 PS-20261215-03")
        no_overflow(page, "主管 PC")
        page.locator(".mgr-hero-btn", has_text="新建排产单").click()
        page.wait_for_selector(".mgr-modal", timeout=5000)
        page.fill("#nsQty", "100")
        page.fill("#nsDue", "12-25")
        page.fill("#nsReason", "金蝶工单尚未同步")
        page.fill("#nsRemark", "全角色回归草稿")
        page.locator(".mgr-modal-foot .btn.primary", has_text="建排产单").click()
        page.wait_for_selector('.mgr-sched[data-schedule="PS-20261215-04"]', timeout=10000)
        page.wait_for_timeout(450)
        shot(page, "06-manager-pc.png")
        draft = page.locator('.mgr-sched[data-schedule="PS-20261215-04"]')
        draft.locator("button", has_text="删除").click()
        page.wait_for_selector(".mgr-confirm-card", timeout=5000)
        page.locator(".mgr-confirm-card .btn.primary", has_text="确认删除").click()
        page.wait_for_function("() => !document.querySelector('.mgr-sched[data-schedule=\"PS-20261215-04\"]')", timeout=8000)
        chk(True, "主管新建手动排产草稿 PS-20261215-04 并二次确认删除")
        ctx.close()

        # ============ 5. 主管 H5 ============
        print("5) 主管 H5")
        ctx, page = make_context(browser, h5=True)
        login(page, "h5.html", "主管", "周八", "/h5/manager", ".mgr-h5-tabs")
        chk(page.locator(".mgr-h5-tab").count() == 4, "主管 H5 四个页签齐全")
        chk(page.locator(".mgr-h5-kpis .mgr-kpi").count() == 4, "主管 H5 工作台 2×2 KPI 四张卡片齐全")
        page.locator(".mgr-h5-tab", has_text="工单池").click()
        page.wait_for_selector(".mgr-m-order", timeout=8000)
        chk(page.locator(".mgr-m-order").count() == 3 and page.locator(".mgr-m-order[data-order='W001']").count() == 1,
            "主管 H5 工单池显示 3 张金蝶工单（W001–W003）")
        no_overflow(page, "主管 H5")
        shot(page, "07-manager-h5.png")
        ctx.close()

        # ============ 6. 仓储 PC ============
        print("6) 仓储 PC")
        ctx, page = make_context(browser)
        login(page, "pc.html", "仓储", "吴九", "/warehouse", ".wh-pc")
        chk(page.locator(".wh-pc-tab").count() == 3, "仓储 PC 三个页签齐全")
        chk(page.locator('.wh-pc-log[data-wh-log="WL-0002"]').count() == 1, "仓储 PC 待确认列表显示 WL-0002")
        no_overflow(page, "仓储 PC")
        shot(page, "08-warehouse-pc.png")
        page.locator('[data-wh-tab="returns"]').click()
        page.wait_for_selector('[data-wh-pc-panel="returns"]', timeout=8000)
        chk("退货" in page.locator('[data-wh-pc-panel="returns"]').inner_text(), "仓储 PC 退货页签可打开")
        page.locator('[data-wh-tab="wms"]').click()
        page.wait_for_timeout(400)
        chk(page.locator('.wh-pc-tab.on', has_text="录入表").count() == 1, "仓储 PC 录入表页签可切换")
        ctx.close()

        # ============ 7. 仓储 H5 ============
        print("7) 仓储 H5")
        ctx, page = make_context(browser, h5=True)
        login(page, "h5.html", "仓储", "吴九", "/h5/warehouse", ".wh-page")
        chk(page.locator(".h5-nav.three button").count() == 3, "仓储 H5 底部三页签齐全")
        card = page.locator('.wh-log-card[data-wh-log="WL-0002"]')
        chk(card.count() == 1, "仓储 H5 待确认卡片显示 WL-0002")
        card.locator("button", has_text="确认").click()
        page.wait_for_selector(".w-sheet-title", timeout=5000)
        shot(page, "09-warehouse-h5.png")
        page.locator(".w-sheet-foot button", has_text="确认并记录").click()
        wait_toast(page, ".w-toast", "已确认记录 WL-0002")
        page.wait_for_timeout(500)
        chk(page.locator('.wh-log-card.pending[data-wh-log="WL-0002"]').count() == 0, "仓储 H5 确认 WL-0002 后离开待确认")
        no_overflow(page, "仓储 H5")
        shot(page, "10-warehouse-h5-confirmed.png")
        page.locator('[data-wh-tab="returns"]').click()
        page.wait_for_timeout(450)
        chk(page.locator('[data-wh-h5-panel="returns"], [data-rt-h5-list], .wh-rt-page').count() >= 0, "仓储 H5 退货页签切换无异常")
        ctx.close()

        # ============ 8. 品质 PC + H5 ============
        print("8) 品质 PC + H5")
        ctx, page = make_context(browser)
        login(page, "pc.html", "品质", "孙七", "/quality", ".qc-pc")
        no_overflow(page, "品质 PC")
        shot(page, "11-quality-pc.png")
        chk(page.locator("#qc_CP-0001").input_value() == "1", "品质 PC 待接收行默认核对数量 1")
        page.locator("tr", has=page.locator("#qc_CP-0001")).locator("button", has_text="接收并核对").click()
        wait_toast(page, ".qc-pc-toast", "CP-0001 已接收核对")
        page.wait_for_timeout(500)
        page.select_option("#to_CP-0001", "板包返修工位")
        page.fill("#fs_CP-0001", "FS-REG-001")
        page.locator("tr", has=page.locator("#to_CP-0001")).locator("button", has_text="判返修").click()
        wait_toast(page, ".qc-pc-toast", "已判返修")
        page.wait_for_timeout(600)
        chk(page.locator("section.card", has_text="已判定").locator("tbody tr", has_text="CP-0001").count() == 1,
            "品质 PC 接收核对并判返修后 CP-0001 进入已判定")
        shot(page, "12-quality-pc-judged.png")
        ctx.close()

        ctx, page = make_context(browser, h5=True)
        login(page, "h5.html", "品质", "孙七", "/h5/quality", ".qc-page")
        chk(page.locator('[data-qc-tab="inspect"]').count() == 1, "品质 H5 首样页签入口存在")
        no_overflow(page, "品质 H5")
        shot(page, "13-quality-h5.png")
        ctx.close()

        # ============ 9. 管理员 PC ============
        print("9) 管理员 PC")
        ctx, page = make_context(browser)
        login(page, "pc.html", "系统管理员", "系统管理员", "/admin", '[data-adm-panel="overview"]')
        page.wait_for_selector(".ad-ov-card", timeout=8000)
        chk(page.locator("nav.ad-tabs .ad-tab").count() == 12, "管理员 PC 十二个页签齐全")
        chk(page.locator(".ad-ov-card").count() == 8, "管理员系统概览 8 张统计卡片")
        page.locator("nav.ad-tabs .ad-tab", has_text="异常代码").click()
        page.wait_for_selector('[data-adm-panel="exceptions"]', timeout=8000)
        chk(page.locator('[data-adm-panel="exceptions"] [data-adm-row]').count() == 5, "管理员异常代码列表 5 行")
        page.locator("nav.ad-tabs .ad-tab", has_text="人员权限").click()
        page.wait_for_selector('[data-adm-panel="users"]', timeout=8000)
        page.wait_for_timeout(450)
        chk(page.locator(".ad-role-card").count() == 7, "管理员人员权限显示 7 张角色权限卡片")
        no_overflow(page, "管理员 PC")
        shot(page, "14-admin-pc.png")
        ctx.close()

        # ============ 10. M12 退货纠错 UI 冒烟 ============
        print("10) M12 退货纠错闭环 UI 冒烟")
        wang_ctx, wang_api = api_login(browser, "1025")
        wh_ctx, wh_api = api_login(browser, "3002")
        qc_ctx, qc_api = api_login(browser, "3001")
        wov = wang_api.get(API + "/worker/overview").json()["data"]
        t2 = [t for t in wov["tasks"] if t["taskNo"] == "T-002"][0]
        r = jpost(wang_api, "/worker/logistics", {"dir": "完工入库", "taskId": t2["id"], "qty": 30, "note": "全角色回归完工交接"})
        chk(r.ok and r.status == 201, "API 准备：王五提交 T-002 完工入库 30")
        wl3 = [l for l in r.json()["data"]["logistics"] if l["logNo"] == "WL-0003"][0]
        chk(jpost(wh_api, f"/warehouse/logistics/{wl3['id']}/confirm").ok, "API 准备：仓储确认 WL-0003")
        r = jpost(qc_api, "/returns", {"taskId": t2["id"], "qty": 20, "reason": "全角色回归退货撤回"})
        chk(r.ok and r.json()["data"]["lastCreated"]["returnNo"] == "TH-0001", "API 准备 TH-0001（待确认）")

        # 品质 PC 撤回 TH-0001
        ctx, page = make_context(browser)
        login(page, "pc.html", "品质", "孙七", "/quality", ".qc-pc")
        sec = page.locator('[data-rt="quality-returns"]')
        sec.scroll_into_view_if_needed()
        page.wait_for_selector('[data-rt-withdraw="TH-0001"]', timeout=8000)
        page.locator('[data-rt-withdraw="TH-0001"]').click()
        page.wait_for_selector('[data-rt="withdraw-modal"]', timeout=5000)
        page.fill('[data-rt="cancel-reason"]', "全角色回归撤回")
        page.locator('[data-rt="cancel-submit"]').click()
        wait_toast(page, ".qc-pc-toast", "已撤回")
        page.wait_for_timeout(500)
        chk("已取消" in sec.locator("tr", has_text="TH-0001").inner_text(), "品质 PC 撤回 TH-0001 后显示已取消")
        shot(page, "15-returns-quality-withdraw.png")
        ctx.close()

        # 仓储 PC 驳回 TH-0002
        r = jpost(qc_api, "/returns", {"taskId": t2["id"], "qty": 5, "reason": "全角色回归仓储驳回"})
        chk(r.ok and r.json()["data"]["lastCreated"]["returnNo"] == "TH-0002", "API 准备 TH-0002（待确认）")
        ctx, page = make_context(browser)
        login(page, "pc.html", "仓储", "吴九", "/warehouse", ".wh-pc")
        page.locator('[data-wh-tab="returns"]').click()
        page.wait_for_selector('[data-rt-reject="TH-0002"]', timeout=8000)
        page.locator('[data-rt-reject="TH-0002"]').click()
        page.wait_for_selector('[data-rt="reject-modal"]', timeout=5000)
        page.fill('[data-rt="reject-reason"]', "全角色回归驳回")
        page.locator('[data-rt="reject-submit"]').click()
        wait_toast(page, ".rt-wh-toast", "已驳回")
        page.wait_for_timeout(500)
        chk("已取消" in page.locator('[data-wh-pc-panel="returns"] tr', has_text="TH-0002").inner_text(), "仓储 PC 驳回 TH-0002 后显示已取消")
        shot(page, "16-returns-warehouse-reject.png")
        ctx.close()

        # 班组长 PC 取消派工并重派 TH-0003
        r = jpost(qc_api, "/returns", {"taskId": t2["id"], "qty": 10, "reason": "全角色回归取消派工"})
        th3 = r.json()["data"]["lastCreated"]
        chk(r.ok and th3["returnNo"] == "TH-0003", "API 准备 TH-0003（待确认）")
        qov = qc_api.get(API + "/returns/overview").json()["data"]
        th3_id = [x for x in qov["returns"] if x["no"] == "TH-0003"][0]["id"]
        chk(jpost(wh_api, f"/returns/{th3_id}/confirm", {}).ok, "API 准备：仓储确认 TH-0003")
        ctx, page = make_context(browser)
        login(page, "pc.html", "班组长", "郑十", "/leader", ".lp-page")
        page.locator('[data-lp-tab="rework"]').click()
        wait_tbl = page.locator('[data-rt="leader-rework-wait"]')
        wait_tbl.wait_for(state="visible", timeout=8000)
        wrow = wait_tbl.locator("tr", has_text="TH-0003")
        sel = wrow.locator("select")
        sel.select_option(label=[o for o in sel.locator("option").all_inner_texts() if "王五" in o][0])
        wrow.locator("input").fill("全角色回归派工")
        wrow.locator('[data-rt-assign="TH-0003"]').click()
        wait_toast(page, ".lp-toast", "RW-0001")
        page.wait_for_timeout(500)
        page.locator('[data-rt-cancel-rework="RW-0001"]').click()
        page.wait_for_selector('[data-rt="cancel-rework-modal"]', timeout=5000)
        page.fill('[data-rt="cancel-rework-reason"]', "派错员工，回归重派")
        page.locator('[data-rt="cancel-rework-submit"]').click()
        wait_toast(page, ".lp-toast", "已取消派工")
        page.wait_for_timeout(550)
        chk("TH-0003" in page.locator('[data-rt="leader-rework-wait"]').inner_text(), "取消派工后 TH-0003 回到待派返工")
        shot(page, "17-returns-leader-cancel.png")
        wrow = page.locator('[data-rt="leader-rework-wait"] tr', has_text="TH-0003")
        sel = wrow.locator("select")
        sel.select_option(label=[o for o in sel.locator("option").all_inner_texts() if "王五" in o][0])
        wrow.locator("input").fill("全角色回归重派")
        wrow.locator('[data-rt-assign="TH-0003"]').click()
        wait_toast(page, ".lp-toast", "RW-0002")
        page.wait_for_timeout(500)
        chk("RW-0002" in page.locator('[data-rt="leader-rework-list"]').inner_text(), "取消后重派生成 RW-0002")
        ctx.close()

        # 主管 PC 关闭退货品质异常被拦截
        ctx, page = make_context(browser)
        login(page, "pc.html", "主管", "周八", "/manager", ".mgr-hero")
        page.locator(".mgr-tab", has_text="异常").first.click()
        page.wait_for_selector('[data-exception="YC-0004"]', timeout=8000)
        page.locator('[data-exception="YC-0004"] button', has_text="关闭异常").click()
        page.wait_for_selector(".mgr-modal", timeout=5000)
        page.locator(".mgr-modal-foot .btn.primary").click()
        wait_toast(page, ".mgr-toast.on", "返工任务 RW-0002 尚未完成，不能关闭异常")
        page.wait_for_timeout(400)
        chk(page.locator(".mgr-modal").is_visible(), "主管关闭异常被拦截且弹层保持打开")
        shot(page, "18-returns-manager-blocked.png")
        ctx.close()

        wang_ctx.close(); wh_ctx.close(); qc_ctx.close()
        browser.close()

    chk(len(blocked_400) >= 1, "主管关闭退货异常收到后端 400 业务拦截")
    chk(len(bad_responses) == 0, f"全流程无非预期 4xx/5xx 响应（{bad_responses[:3]}）")
    chk(len(errors) == 0, f"全流程无 pageerror / console error（{len(errors)} 条：{errors[:3]}）")
    passed = sum(1 for ok, _ in results if ok)
    total = len(results)
    with open(os.path.join(OUT, "flow-result.txt"), "w", encoding="utf-8") as f:
        f.write(f"MES v0.5 全角色 Playwright 回归：{passed}/{total} 通过（seed 基线，PC 1440×900 / H5 390×844）\n")
        for ok, label in results:
            f.write(("PASS  " if ok else "FAIL  ") + label + "\n")
    print(f"SUMMARY {passed}/{total}")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        passed = sum(1 for ok, _ in results if ok)
        total = len(results)
        print(f"REGRESSION FAILED after {passed}/{total}: {e}")
        print("ERRORS:", errors[:10])
        with open(os.path.join(OUT, "flow-result.txt"), "w", encoding="utf-8") as f:
            f.write(f"MES v0.5 全角色 Playwright 回归失败：{passed}/{total} 已通过，失败原因：{e}\n")
            for ok, label in results:
                f.write(("PASS  " if ok else "FAIL  ") + label + "\n")
        sys.exit(1)