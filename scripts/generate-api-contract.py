#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成 MES v0.5 API 契约文档（Markdown）与 OpenAPI 3.0.3 JSON。

用法：
    python scripts/generate-api-contract.py

输出：
    docs/05-API契约/MES-v0.5-API接口契约.md
    docs/05-API契约/openapi.json
    apps/api/src/modules/contract/openapi.json （供 GET /api/v1/openapi.json 公开读取）

注意：路由清单自动从 apps/api/src/modules/**/*.controller.ts 提取；新增接口后请在本脚本
补充 META / 请求体 DTO 定义，再重新生成，避免文档与源码漂移。
"""
from __future__ import annotations

import json
import re
from collections import OrderedDict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
API_MODULES = ROOT / "apps/api/src/modules"
OUT_DIR = ROOT / "docs/05-API契约"
SRC_SPEC = ROOT / "apps/api/src/modules/contract/openapi.json"

VERSION = "0.5.0"
TODAY = "2026-12-26"

ROLE_LABELS = {
    "worker": "员工",
    "leader": "班组长",
    "quality": "品质员",
    "warehouse": "仓储员",
    "statistician": "统计员",
    "manager": "主管",
    "admin": "系统管理员",
}

TAG_OF_PREFIX = OrderedDict([
    ("health", ("system", "系统与契约")),
    ("openapi", ("system", "系统与契约")),
    ("auth", ("auth", "认证")),
    ("worker", ("worker", "员工 H5")),
    ("leader", ("leader", "班组长")),
    ("quality", ("quality", "品质")),
    ("warehouse", ("warehouse", "仓储")),
    ("returns", ("returns", "退货返工")),
    ("stats", ("stats", "统计")),
    ("manager", ("manager", "主管")),
    ("kingdee", ("kingdee", "金蝶缓存")),
    ("master-data", ("master-data", "主数据与管理员")),
])

PUBLIC_ROUTES = {
    "GET /auth/mock-accounts",
    "POST /auth/mock-login",
    "GET /auth/feishu/url",
    "GET /auth/feishu/callback",
    "GET /health",
    "GET /openapi.json",
}
ANY_AUTH_ROUTES = {"GET /auth/me", "POST /auth/logout"}


# ---------------------------------------------------------------------------
# DTO / Schema 定义
# ---------------------------------------------------------------------------

def S(fields):
    """fields: list of (name, schema, required, md_type, md_desc)"""
    props = OrderedDict()
    required = []
    for name, schema, req, _t, _d in fields:
        props[name] = schema
        if req:
            required.append(name)
    out = {"type": "object", "properties": props}
    if required:
        out["required"] = required
    return out


def string(desc, **kw):
    d = {"type": "string", "description": desc}
    d.update(kw)
    return d


def integer(desc, **kw):
    d = {"type": "integer", "description": desc}
    d.update(kw)
    return d


def boolean(desc, **kw):
    d = {"type": "boolean", "description": desc}
    d.update(kw)
    return d


def obj(desc, **kw):
    d = {"type": "object", "description": desc, "additionalProperties": True}
    d.update(kw)
    return d


def array(items, desc, **kw):
    d = {"type": "array", "items": items, "description": desc}
    d.update(kw)
    return d


def anyv(desc):
    return {"description": desc}


F = lambda name, schema, req, md_type, md_desc: (name, schema, req, md_type, md_desc)

SCHEMAS = OrderedDict()

SCHEMAS["MockLoginDto"] = S([
    F("employeeNo", string("工号", minLength=1, maxLength=32), True, "string", "工号，例如 `1024`"),
])

SCHEMAS["AttendanceActionDto"] = S([
    F("action", string("出勤动作", enum=["start", "rest", "resume", "end"]), True, "enum", "`start` 开工 / `rest` 休息 / `resume` 继续开工 / `end` 下班"),
])

SCHEMAS["SaveHourlyDefectDto"] = S([
    F("defectNo", string("次品单号（可选）"), False, "string", "已有次品单号"),
    F("code", string("不良代码"), True, "string", "不良代码，如 `D02`"),
    F("qty", integer("不良数量", minimum=1), True, "int(≥1)", "不良数量"),
    F("note", string("备注"), False, "string", "备注（≤255 字）"),
])

SCHEMAS["SaveHourlyDto"] = S([
    F("slot", string("小时时段", pattern=r"^\d{2}:00-\d{2}:00$"), True, "string", "`HH:00-HH:00`，如 `09:00-10:00`"),
    F("qty", integer("本时段报工数量", minimum=0), True, "int(≥0)", "本时段报工数量"),
    F("note", string("备注"), False, "string", "备注"),
    F("defectOn", boolean("是否同步登记次品"), False, "boolean", "是否开启次品登记"),
    F("defects", array({"$ref": "#/components/schemas/SaveHourlyDefectDto"}, "本时段次品明细"), False, "SaveHourlyDefectDto[]", "次品明细，开启次品登记时使用"),
])

SCHEMAS["SubmitTotalDto"] = S([
    F("totalQty", integer("总报数量", minimum=0, maximum=1000000), True, "int(≥0)", "总报数量（不超过 1,000,000）"),
    F("oweReason", string("欠产原因"), False, "string", "欠产原因（总报小于派工数量时使用）"),
    F("photoCount", integer("照片数量", minimum=0), False, "int", "附带照片数量（仅记录，不存图片）"),
    F("photoDataUrl", string("照片 DataURL"), False, "string", "可选，单张 DataURL（≤200000 字符）；仅记录，不存文件"),
])

SCHEMAS["CreateDefectDto"] = S([
    F("taskId", string("任务 ID"), True, "string", "任务 ID（字符串化整型）"),
    F("code", string("不良代码"), True, "string", "不良代码"),
    F("qty", integer("不良数量", minimum=1), True, "int(≥1)", "不良数量"),
    F("note", string("备注"), False, "string", "备注"),
])

SCHEMAS["EditDefectDto"] = S([
    F("code", string("不良代码"), True, "string", "不良代码"),
    F("qty", integer("不良数量", minimum=1), True, "int(≥1)", "不良数量"),
    F("note", string("备注"), False, "string", "备注"),
])

SCHEMAS["CreateLogisticsDto"] = S([
    F("dir", string("物流方向", enum=["领料", "退料", "成品入库", "完工入库"]), True, "enum", "`领料` / `退料` / `成品入库` / `完工入库`"),
    F("taskId", string("任务 ID"), False, "string", "关联任务 ID（任务类物流建议必填）"),
    F("fromCode", string("调出仓编码"), False, "string", "调出仓编码"),
    F("toCode", string("调入仓编码"), False, "string", "调入仓编码"),
    F("productCode", string("产品编码"), False, "string", "产品编码（无任务时使用）"),
    F("qty", integer("数量", minimum=1), True, "int(≥1)", "数量"),
    F("note", string("备注"), False, "string", "备注"),
])

SCHEMAS["ResubmitLogisticsDto"] = S([
    F("qty", integer("数量", minimum=1), True, "int(≥1)", "修正后的数量"),
    F("note", string("备注"), False, "string", "备注"),
])

SCHEMAS["DispatchTaskDto"] = S([
    F("scheduleId", string("排产单 ID", pattern=r"^\d+$"), True, "string", "排产单 ID（纯数字字符串）"),
    F("assigneeId", string("员工 ID", pattern=r"^\d+$"), True, "string", "员工 ID（纯数字字符串）"),
    F("processId", string("工序 ID", pattern=r"^\d+$"), True, "string", "工序 ID（纯数字字符串）"),
    F("machineLineId", string("机台/线体 ID", pattern=r"^\d+$"), True, "string", "机台/线体 ID（纯数字字符串）"),
    F("plannedQty", integer("派工数量", minimum=1, maximum=1000000), True, "int(1..1000000)", "派工数量"),
    F("planTime", string("计划时间"), False, "string", "计划时间文本（≤64 字）"),
    F("note", string("备注"), False, "string", "备注（≤200 字）"),
    F("isInsert", boolean("是否插单"), False, "boolean", "是否插单"),
    F("smallProc", string("小工序说明"), False, "string", "小工序说明（≤64 字）"),
])

SCHEMAS["ReturnReportDto"] = S([
    F("reason", string("退回原因"), True, "string", "退回原因（≤255 字）"),
])

SCHEMAS["ReturnStatsReportDto"] = S([
    F("reason", string("退回原因"), True, "string", "退回原因（≤255 字）"),
])

SCHEMAS["EditStatsReportDto"] = S([
    F("toTotalQty", integer("改后总报", minimum=0, maximum=1000000), True, "int(0..1000000)", "改后总报数量"),
    F("reason", string("改数原因"), True, "string", "改数原因（≤255 字）"),
])

SCHEMAS["BatchReviewStatsDto"] = S([
    F("ids", array({"type": "string"}, "报工单 ID 列表", minItems=1, maxItems=200), True, "string[]", "报工单 ID（字符串化整型）数组，1–200 条"),
])

SCHEMAS["CreateStatsExportDto"] = S([
    F("exportType", string("导出类型", pattern=r"^[a-zA-Z0-9_]{1,32}$"), True, "string", "字母/数字/下划线，1–32 位"),
    F("fileName", string("文件名"), True, "string", "文件名（≤255 字）"),
    F("sheetCount", integer("Sheet 数", minimum=1, maximum=200), True, "int(1..200)", "Sheet 数量"),
    F("rowCount", integer("行数", minimum=0, maximum=100000), True, "int(0..100000)", "导出行数"),
    F("filterJson", obj("筛选条件快照"), False, "object", "筛选条件 JSON（仅落库记录）"),
])

SCHEDULE_FIELDS = [
    F("kingdeeOrderNo", string("金蝶工单号"), False, "string", "金蝶工单号（≤32 字，可选）"),
    F("workshopCode", string("车间编码", enum=["CHAO_HAN", "BAN_BAO"]), True, "enum", "`CHAO_HAN` 超焊 / `BAN_BAO` 板包"),
    F("materialCode", string("物料编码"), True, "string", "物料编码（≤64 字）"),
    F("qty", integer("排产数量", minimum=1, maximum=1000000), True, "int(1..1000000)", "排产数量"),
    F("due", string("交期"), True, "string", "交期 `YYYY-MM-DD`（≤20 字）"),
    F("priority", string("优先级", enum=["normal", "urgent", "普通", "急"]), False, "enum", "默认 `normal`；兼容传 `普通` / `急`"),
    F("noOrderReason", string("无工单原因"), False, "string", "无金蝶工单时说明（≤255 字）"),
    F("remark", string("备注"), False, "string", "备注（≤255 字）"),
]
SCHEMAS["CreateScheduleDto"] = S(SCHEDULE_FIELDS)
SCHEMAS["UpdateScheduleDto"] = S(SCHEDULE_FIELDS)

SCHEMAS["WithdrawScheduleDto"] = S([
    F("reason", string("撤回原因"), False, "string", "撤回原因（≤255 字）"),
])
SCHEMAS["ForceCompleteScheduleDto"] = S([
    F("reason", string("强制完工原因"), False, "string", "强制完工原因（≤255 字）"),
])
SCHEMAS["RebindScheduleDto"] = S([
    F("kingdeeOrderNo", string("金蝶工单号"), False, "string", "要补绑的金蝶工单号"),
    F("diffReason", string("差异原因"), False, "string", "差异原因（≤120 字）"),
])
SCHEMAS["CloseExceptionDto"] = S([
    F("note", string("关闭说明"), False, "string", "关闭异常说明（≤200 字）"),
])

SCHEMAS["ReasonDto"] = S([
    F("reason", string("原因"), True, "string", "操作原因（≤255 字）"),
])
SCHEMAS["BulkEnteredDto"] = S([
    F("ids", array({"type": "string", "pattern": r"^\d+$"}, "物流 ID 列表", minItems=1, maxItems=200), True, "string[]", "物流 ID（纯数字字符串）1–200 条"),
])
SCHEMAS["CreateWarehouseExportDto"] = S([
    F("exportType", string("导出类型", enum=["daily", "history"]), True, "enum", "`daily` 当日总表 / `history` 历史总表"),
])

SCHEMAS["ReceiveDefectDto"] = S([
    F("checkQty", anyv("核对数量（service 校验，可传数字/字符串）"), False, "number | string", "核对数量，按 service 口径校验"),
    F("checkNote", anyv("差异说明"), False, "string", "差异说明（与实收不一致时填写）"),
])
SCHEMAS["JudgeDefectDto"] = S([
    F("decision", anyv("处置决定（返修/报废/退回）"), False, "string", "处置决定；业务校验在 service 内"),
    F("dest", anyv("去向"), False, "string", "返修工位 / 报废仓 / 退回去向"),
    F("fs", anyv("飞书单号/补充说明"), False, "string", "飞书单号或补充说明"),
])
SCHEMAS["CreateInspectionDto"] = S([
    F("task", anyv("任务/产品信息"), False, "any", "任务 ID 或任务信息（前端传值，service 校验）"),
    F("sampleQty", anyv("抽检数量"), False, "number | string", "抽检数量"),
    F("result", anyv("检测结果"), False, "string", "合格 / 不合格等"),
    F("reason", anyv("异常原因"), False, "string", "不合格原因"),
    F("disposal", anyv("处置方式"), False, "string", "处置方式"),
])

SCHEMAS["CreateReturnDto"] = S([
    F("taskId", anyv("原任务 ID"), False, "string", "原生产任务 ID（service 校验）"),
    F("qty", anyv("退货数量"), False, "number | string", "退货数量"),
    F("reason", anyv("退货原因"), False, "string", "退货原因"),
    F("defectCodeId", anyv("不良代码 ID"), False, "string", "不良代码 ID（可选）"),
    F("originalLogisticsId", anyv("原物流 ID"), False, "string", "多条有效完工物流时需指定原物流"),
])
SCHEMAS["ConfirmReturnDto"] = S([
    F("wmsOfflineResult", anyv("线下冲减结果"), False, "string", "原物流已录入 WMS 时必填"),
    F("wmsOfflineNote", anyv("线下冲减备注"), False, "string", "原物流已录入 WMS 时必填"),
])
SCHEMAS["AssignReworkDto"] = S([
    F("assigneeId", anyv("返工员工 ID"), False, "string", "本车间员工 ID（service 校验）"),
    F("remark", anyv("返工说明"), False, "string", "返工说明（可选）"),
])
SCHEMAS["CancelReturnDto"] = S([
    F("reason", anyv("撤回/驳回原因"), False, "string", "品质撤回或仓储驳回原因"),
])
SCHEMAS["CancelReworkDto"] = S([
    F("reason", anyv("取消原因"), False, "string", "取消返工派工原因"),
])

SCHEMAS["CreateProductDto"] = S([
    F("materialCode", string("物料编码", minLength=1, maxLength=64), True, "string", "唯一物料编码（1–64 字）"),
    F("name", string("产品名称", minLength=1, maxLength=128), True, "string", "名称（1–128 字）"),
    F("spec", string("规格型号"), False, "string", "规格型号"),
    F("unit", string("单位"), False, "string", "单位"),
])
SCHEMAS["UpdateProductDto"] = S([
    F("name", string("名称"), False, "string", "名称（≤128 字）"),
    F("spec", string("规格型号"), False, "string", "规格型号"),
    F("unit", string("单位"), False, "string", "单位"),
])

SCHEMAS["CreateProcessDto"] = S([
    F("processCode", string("工序编码", minLength=1, maxLength=32), True, "string", "唯一工序编码（1–32 字）"),
    F("name", string("工序名称", minLength=1, maxLength=64), True, "string", "工序名称"),
    F("workshopCode", string("车间编码", enum=["CHAO_HAN", "BAN_BAO"]), True, "enum", "`CHAO_HAN` / `BAN_BAO`"),
    F("defaultMachineId", string("默认机台 ID"), False, "string", "默认机台/线体 ID"),
    F("standardCapacity", integer("标准产能", minimum=1, maximum=100000), False, "int(1..100000)", "标准产能"),
    F("allProducts", boolean("适用全部产品"), False, "boolean", "是否适用全部产品"),
    F("productIds", array({"type": "string"}, "适用产品 ID 列表"), False, "string[]", "适用产品 ID 列表（allProducts=false 时使用）"),
])
SCHEMAS["UpdateProcessDto"] = S([
    F("name", string("工序名称"), False, "string", "工序名称"),
    F("defaultMachineId", string("默认机台 ID"), False, "string", "默认机台/线体 ID"),
    F("standardCapacity", integer("标准产能", minimum=1, maximum=100000), False, "int(1..100000)", "标准产能"),
    F("allProducts", boolean("适用全部产品"), False, "boolean", "是否适用全部产品"),
    F("productIds", array({"type": "string"}, "适用产品 ID 列表"), False, "string[]", "适用产品 ID 列表"),
])

SCHEMAS["CreateMachineDto"] = S([
    F("workshopCode", string("车间编码", enum=["CHAO_HAN", "BAN_BAO"]), True, "enum", "`CHAO_HAN` / `BAN_BAO`"),
    F("code", string("机台/线体编码", minLength=1, maxLength=32), True, "string", "编码（1–32 字）"),
    F("name", string("名称", minLength=1, maxLength=64), True, "string", "名称（1–64 字）"),
    F("lineType", string("线体类型"), False, "string", "线体类型"),
])
SCHEMAS["UpdateMachineDto"] = S([
    F("name", string("名称"), False, "string", "名称（≤64 字）"),
    F("lineType", string("线体类型"), False, "string", "线体类型"),
])

SCHEMAS["CreateWarehouseDto"] = S([
    F("code", string("仓库编码", minLength=1, maxLength=32), True, "string", "编码（1–32 字）"),
    F("name", string("仓库名称", minLength=1, maxLength=64), True, "string", "名称（1–64 字）"),
    F("type", string("仓库类型", enum=["车间仓", "线边仓", "车间成品仓", "成品仓", "虚拟节点", "历史仓"]), True, "enum", "仓库类型"),
    F("isVirtual", boolean("是否虚拟仓"), False, "boolean", "是否虚拟仓"),
    F("note", string("备注"), False, "string", "备注"),
])
SCHEMAS["UpdateWarehouseDto"] = S([
    F("name", string("名称"), False, "string", "名称（≤64 字）"),
    F("type", string("仓库类型", enum=["车间仓", "线边仓", "车间成品仓", "成品仓", "虚拟节点", "历史仓"]), False, "enum", "仓库类型"),
    F("note", string("备注"), False, "string", "备注"),
])

SCHEMAS["CreateDefectCodeDto"] = S([
    F("code", string("不良代码", minLength=1, maxLength=32), True, "string", "不良代码（1–32 字）"),
    F("name", string("名称", minLength=1, maxLength=64), True, "string", "名称（1–64 字）"),
    F("type", string("分类"), False, "string", "分类"),
])
SCHEMAS["UpdateDefectCodeDto"] = S([
    F("name", string("名称"), False, "string", "名称"),
    F("type", string("分类"), False, "string", "分类"),
])

SCHEMAS["CreateExceptionCodeDto"] = S([
    F("code", string("异常代码", minLength=1, maxLength=32), True, "string", "异常代码（1–32 字）"),
    F("name", string("名称", minLength=1, maxLength=64), True, "string", "名称（1–64 字）"),
])
SCHEMAS["UpdateExceptionCodeDto"] = S([
    F("name", string("名称"), False, "string", "名称"),
])

SCHEMAS["ChangeLogExportDto"] = S([
    F("fileName", string("文件名"), True, "string", "文件名（1–255 字）"),
    F("sheetCount", integer("Sheet 数", minimum=1), True, "int(≥1)", "Sheet 数量"),
    F("rowCount", integer("行数", minimum=0), True, "int(≥0)", "导出行数"),
    F("filterJson", obj("筛选条件快照"), False, "object", "筛选条件 JSON"),
])

SCHEMAS["CreateUserDto"] = S([
    F("employeeNo", string("工号", minLength=1, maxLength=32), True, "string", "工号（1–32 字）"),
    F("name", string("姓名", minLength=1, maxLength=64), True, "string", "姓名（1–64 字）"),
    F("roleCode", string("角色编码", enum=list(ROLE_LABELS.keys())), True, "enum", "7 种角色之一"),
    F("workshopCode", string("所属车间", enum=["CHAO_HAN", "BAN_BAO"]), False, "enum", "非全部车间时必须指定"),
    F("allWorkshops", boolean("全部车间"), False, "boolean", "是否全部车间"),
    F("feishuOpenId", string("飞书 Open ID"), False, "string", "飞书 Open ID（唯一，可选）"),
])
SCHEMAS["UpdateUserDto"] = S([
    F("name", string("姓名"), False, "string", "姓名（≤64 字）"),
    F("roleCode", string("角色编码", enum=list(ROLE_LABELS.keys())), False, "enum", "7 种角色之一"),
    F("workshopCode", string("所属车间", enum=["CHAO_HAN", "BAN_BAO"]), False, "enum", "所属车间"),
    F("allWorkshops", boolean("全部车间"), False, "boolean", "是否全部车间"),
    F("feishuOpenId", string("飞书 Open ID"), False, "string", "飞书 Open ID"),
])

USER_PROFILE_SCHEMA = S([
    F("id", string("用户 ID"), True, "string", "字符串化整型"),
    F("employeeNo", string("工号"), True, "string", "工号"),
    F("name", string("姓名"), True, "string", "姓名"),
    F("roleCode", string("角色编码"), True, "string", "角色编码"),
    F("roleLabel", string("角色名称"), True, "string", "角色中文名"),
    F("workshopCode", string("车间编码"), False, "string | null", "所属车间；跨车间账号可为 null"),
    F("workshopName", string("车间名称"), False, "string | null", "车间名称"),
    F("allWorkshops", boolean("全部车间"), True, "boolean", "是否全部车间"),
])

API_ENVELOPE_SCHEMA = {
    "type": "object",
    "properties": OrderedDict([
        ("code", {"type": "integer", "example": 0, "description": "业务码；成功恒为 0，失败等于 HTTP 状态码"}),
        ("message", {"type": "string", "example": "ok", "description": "成功为 ok，失败为中文错误信息"}),
        ("data", {"description": "业务数据；结构见各接口描述"}),
        ("requestId", {"type": "string", "description": "请求追踪 ID，与响应头 X-Request-Id 一致"}),
    ]),
    "required": ["code", "message", "data", "requestId"],
}
API_ERROR_SCHEMA = {
    "type": "object",
    "properties": OrderedDict([
        ("code", {"type": "integer", "example": 400, "description": "HTTP 状态码"}),
        ("message", {"type": "string", "example": "参数校验失败", "description": "中文错误信息"}),
        ("details", {"description": "可选；校验错误数组或错误详情"}),
        ("requestId", {"type": "string", "description": "请求追踪 ID"}),
    ]),
    "required": ["code", "message", "requestId"],
}


# ---------------------------------------------------------------------------
# 接口元数据：key = "METHOD /path"（Nest 路径，保留 :param）
# ---------------------------------------------------------------------------

META = OrderedDict()


def add_meta(key, summary, resp="操作结果对象（见统一响应包络）", desc=""):
    META[key] = {"summary": summary, "resp": resp, "desc": desc}


# 系统
add_meta("GET /health", "健康检查（公开）", "`{ status, db, version, time, bizDate, authMode }`")
add_meta("GET /openapi.json", "获取 OpenAPI 3.0.3 契约 JSON（公开）", "原始 OpenAPI 3.0.3 JSON（不套统一响应包络）", "供 Swagger UI / Apifox / Postman 直接导入。")

# 认证
add_meta("GET /auth/mock-accounts", "获取演示账号列表（仅 mock 模式）", "`{ mode, accounts: UserProfile[] }`")
add_meta("POST /auth/mock-login", "演示账号登录并写入会话 Cookie", "`{ user: UserProfile, expiresAt }`；响应头 `Set-Cookie: mes_v05_sid=...`", "仅 `AUTH_MODE=mock` 可用。成功后可携带 Cookie 调用其他接口。")
add_meta("GET /auth/me", "获取当前登录用户", "`UserProfile`")
add_meta("POST /auth/logout", "退出登录并清除 Cookie", "`{ ok: true }`")
add_meta("GET /auth/feishu/url", "获取飞书 OAuth 授权地址", "`{ url }`；未配置 FEISHU_APP_ID / FEISHU_OAUTH_REDIRECT_URI 时返回 503", "飞书登录尚未启用，仅返回拼装后的授权地址。")
add_meta("GET /auth/feishu/callback", "飞书 OAuth 回调（占位）", "—", "当前抛出 501 Not Implemented；正式飞书登录待接入。")

# 员工 H5
W_OV = "`WorkerOverview`（操作后返回完整刷新总览，结构同 GET /worker/overview）"
add_meta("GET /worker/overview", "员工工作台总览", "`{ date, now, clockMin, user, rules, attendance, tasks, defectReports, defectCodes, logistics, reworkTasks }`")
add_meta("POST /worker/attendance", "员工出勤操作（开工/休息/继续/下班）", W_OV)
add_meta("POST /worker/tasks/:id/start", "开始任务", W_OV, "仅待接收任务可开始；需先完成当日开工且不能有未结任务。")
add_meta("POST /worker/tasks/:id/finish", "结束任务（进入待总报）", W_OV)
add_meta("PUT /worker/tasks/:id/hourly", "保存或更新小时报工", W_OV, "按 `slot` 覆盖保存，可同时登记本时段次品。")
add_meta("DELETE /worker/tasks/:id/hourly/:slot", "删除某时段小时报工", W_OV, "`:slot` 需 URL 编码，如 `09%3A00-10%3A00`。")
add_meta("POST /worker/tasks/:id/submit", "提交总报", W_OV)
add_meta("POST /worker/defects", "登记次品", W_OV)
add_meta("POST /worker/defects/:id/withdraw", "撤回次品单", W_OV)
add_meta("PUT /worker/defects/:id", "修改次品单（草稿/被退回）", W_OV)
add_meta("POST /worker/defects/:id/resubmit", "重新提交被退回次品单", W_OV)
add_meta("POST /worker/logistics", "登记物料物流（领料/退料/成品入库/完工入库）", W_OV)
add_meta("POST /worker/logistics/:id/resubmit", "重新提交被驳回物流", W_OV)
add_meta("POST /worker/rework/:id/start", "开始返工任务", W_OV)
add_meta("POST /worker/rework/:id/finish", "完成返工任务", W_OV)

# 班组长
add_meta("GET /leader/overview", "班组长工作台总览", "`{ date, now, user, pendingSchedules, acceptedSchedules, tasks, team, pendingReports, machines }`")
L_OV = "`LeaderOverview`（操作后返回完整刷新总览，结构同 GET /leader/overview）"
add_meta("POST /leader/schedules/:id/receive", "接收排产单", L_OV)
add_meta("POST /leader/dispatch", "派工（普通派工/插单）", L_OV)
add_meta("POST /leader/tasks/:id/withdraw", "撤回已派任务", L_OV)
add_meta("POST /leader/reports/:id/confirm", "确认报工单", L_OV)
add_meta("POST /leader/reports/:id/return", "退回报工单", L_OV)
add_meta("POST /leader/schedules/:id/complete", "排产单完工结单", L_OV)

# 品质
add_meta("GET /quality/overview", "品质工作台总览（品质员/统计员只读）", "`{ date, bizDate, now, defects, inspections, tasks }`")
Q_OV = "`QualityOverview`（返回完整刷新总览）"
add_meta("POST /quality/defects/:no/receive", "次品接收核对", Q_OV, "路径 `:no` 为次品单号（如 `CP-0001`）。")
add_meta("POST /quality/defects/:no/judge", "次品判定处置", "`QualityOverview` + `lastJudge`（本次判定结果）")
add_meta("POST /quality/inspections", "登记首样检测/复检", "`QualityOverview` + `lastInspection`（本次检测记录）")

# 仓储
add_meta("GET /warehouse/overview", "仓储工作台总览（仓储员/统计员只读）", "`{ user, date, bizDate, now, logs, batches, currentBatchNo, nextBatchNo, dailyExport, dailyRowsCount, masterCount, flows }`；`flows` 为 8 仓流水")
WH_OV = "`WarehouseOverview`（操作后返回完整刷新总览）"
add_meta("POST /warehouse/logistics/:id/confirm", "确认物料物流", WH_OV)
add_meta("POST /warehouse/logistics/:id/reject", "驳回物料物流", WH_OV)
add_meta("POST /warehouse/logistics/:id/void", "作废物料物流", WH_OV)
add_meta("POST /warehouse/logistics/:id/difference", "标记物料物流差异", WH_OV)
add_meta("POST /warehouse/logistics/:id/mark-entered", "标记物流已录入 WMS", WH_OV)
add_meta("POST /warehouse/logistics/mark-entered-bulk", "批量标记物流已录入 WMS", WH_OV)
add_meta("POST /warehouse/batches/generate", "生成 WMS 录入批次", WH_OV)
add_meta("POST /warehouse/exports", "生成 WMS 导出数据（XLSX 内容 JSON）", "`{ exportType, fileName, sheets, sheetCount, sourceRows, sheetRows, batchCount, exportedAt, exportedBy, overview }`", "返回前端生成 XLSX 所需 JSON，不是二进制文件流；调用后已写导出记录并更新批次导出状态。")

# 退货返工
RET_OV = "`ReturnsOverview`（操作后返回完整刷新总览，结构同 GET /returns/overview）"
add_meta("GET /returns/overview", "退货返工总览（按角色视角返回）", "`{ date, now, user, stats, returns, eligibleTasks, defectCodes, workers }`；`stats` 含 `pendingConfirm/confirmed/cancelled/pendingRework/reworkTodo/reworkDone`")
add_meta("POST /returns", "品质创建退货单", "`ReturnsOverview` + `lastCreated { id, returnNo, exceptionNo }`")
add_meta("POST /returns/:id/confirm", "仓储确认退货单（已入 WMS 需线下冲减结果/备注）", "`ReturnsOverview` + `lastConfirmed { id, no, qty, wmsOfflineRequired, wmsOfflineResult }`")
add_meta("POST /returns/:id/cancel", "撤回/驳回待确认退货单（品质或仓储）", "`ReturnsOverview` + `lastCancelled { id, no, qty, action }`")
add_meta("POST /returns/:id/rework", "班组长派返工（仅已确认退货单，可重派）", "`ReturnsOverview` + `lastRework { id, no, returnNo, assigneeName }`")
add_meta("POST /returns/rework/:reworkId/cancel", "班组长取消待接收返工派工", "`ReturnsOverview` + `lastReworkCancelled { id, no, returnNo, status }`")

# 统计
add_meta("GET /stats/overview", "统计员总览与七类台账", "`{ date, now, user, metrics, reports, tasks, schedules, attendance, exceptions, ledgers }`；`ledgers` 含 `daily/report/material/wip/quality/exception/change`")
ST_OV = "`StatsOverview`（操作后返回完整刷新总览，结构同 GET /stats/overview）"
add_meta("POST /stats/reports/batch-review", "批量复核报工单（1–200 条）", ST_OV)
add_meta("POST /stats/reports/:id/review", "单张报工复核通过", ST_OV)
add_meta("POST /stats/reports/:id/return", "退回报工单", ST_OV)
add_meta("POST /stats/reports/:id/edit", "统计改数并留痕", ST_OV)
add_meta("POST /stats/exports", "记录导出日志（仅写日志，不返回文件）", "`{ id }`", "前端生成 XLSX 后调用本接口登记导出记录。")

# 主管
add_meta("GET /manager/overview", "主管工作台总览", "`{ user, bizDate, now, leaders, products, schedules, orders, sync, exceptions, metrics, taskStatusCounts, dashboard }`；`dashboard` 含 `plan/qualified/wip/defect/planRate/order/orderQualified/orderRate/orderRemain/risk/riskDetail/orderRisks`")
M_OV = "`ManagerOverview`（操作后返回完整刷新总览，结构同 GET /manager/overview）"
add_meta("POST /manager/schedules", "新建排产单/手动补排", M_OV)
add_meta("PUT /manager/schedules/:id", "编辑排产单", M_OV)
add_meta("DELETE /manager/schedules/:id", "删除排产单", M_OV)
add_meta("POST /manager/schedules/:id/issue", "下发排产单", M_OV)
add_meta("POST /manager/schedules/:id/withdraw", "撤回排产单", M_OV)
add_meta("POST /manager/schedules/:id/force-complete", "强制完工", M_OV)
add_meta("POST /manager/schedules/:id/rebind", "补绑金蝶工单", M_OV)
add_meta("POST /manager/exceptions/:id/close", "关闭异常（存在未完成返工等联动时会被校验拦截）", M_OV)

# 金蝶
add_meta("GET /kingdee/orders", "查询金蝶工单缓存", "工单缓存数组：`{ id, orderNo, materialCode, materialName, workshopCode, plannedQty, completedQty, remainingQty, orderStatus, dueDate, planStartAt, planFinishAt, rawPayload, syncedAt }`")
add_meta("GET /kingdee/work-orders", "分页查询金蝶工单明细缓存（管理员金蝶工单页）", "`{ total, page, pageSize, list, summary: { totalAll, totalMes, workshops[], statuses[] } }`；`list` 项含 `billNo/rowId/bizDate/materialCode/materialName/spec/unit/workshopName/workshopCode/plannedQty/completedQty/docStatus/docStatusLabel/bizStatus/bizStatusLabel/dueDate/saleOrderNo/syncedAt`。", "`scope=mes` 仅统计车间名称匹配 超声焊/超焊/焊接/板包装/板包 的明细；`scope=all` 返回全部金蝶工单明细。")
add_meta("GET /kingdee/sync-status", "查询金蝶工单同步状态与调度配置（管理员同步中心）", "`{ mode, hubConfigured, autoSyncEnabled, intervalSeconds, running, lastSyncedAt, lastRun, runs[], stats: { workOrderLines, workOrderBills, mesLines, kingdeeProducts }, cursor }`", "`mode=hub` 表示已配置 HUB 凭据走集成中心，`mock` 表示无凭据本地演示；默认每 120 秒自动同步。")
add_meta("GET /kingdee/sync-runs", "查询最近 N 次金蝶工单同步记录（默认 30，最大 200）", "同步记录数组（仅 `resource=work_order`）：`{ id, runNo, triggerType, triggerLabel, resource, status, statusLabel, totalCount, successCount, failedCount, errorSummary, errors, startedAt, finishedAt, operatorId, createdAt }`")
add_meta("POST /kingdee/sync", "手动触发金蝶工单与物料同步（管理员/主管）", "新建并执行完成的同步记录对象（`{ runNo, triggerType, resource: 'work_order', status, totalCount, successCount, failedCount, ... }`）", "只读拉取金蝶工单明细并缓存，MES 相关车间物料合并进产品主数据；同一时刻仅一轮，进行中返回 409；`mock` 模式仅演示工单缓存，不写假产品。")

# 主数据 / 管理员（不含 CRUD 自动生成的部分）
add_meta("GET /master-data/bootstrap", "获取主数据启动包", "`{ workshops, products, processes, machines, warehouses, defectCodes, exceptionCodes }`", "任意已登录角色可读；前端主要用于页面初始化。")
add_meta("GET /master-data/overview", "管理员系统概览", "`{ bizDate, counts: { products, processes, machines, warehouses, defects, exceptions, users, changeLogs, operationLogs }, kingdee: { mode, hubConfigured, autoSyncEnabled, intervalSeconds, running, lastSyncedAt, lastRun, recentRuns[], stats }, recentChanges[], recentOperations[] }`", "仅管理员 PC；前端默认每 20 秒静默轮询。")
add_meta("GET /master-data/operation-logs", "分页查询操作日志（管理员）", "`{ total, page, pageSize, list }`；`list` 项含 `id/createdAt/userName/roleCode/roleLabel/workshopCode/module/moduleLabel/action/actionLabel/entityType/entityTypeLabel/entityNo/summary/result/resultLabel`", "支持按模块、关键词筛选；`result` 为 `success/fail`。")
add_meta("GET /master-data/change-logs", "分页查询主数据变更记录（管理员）", "`{ total, page, pageSize, list }`", "`list` 项含 `entityType/entityId/entityNo/entityName/workshopCode/action/changes/summary/operatorId/operatorName/createdAt/entityTypeLabel`。")
add_meta("GET /master-data/change-logs/export", "导出主数据变更记录数据（最多 10000 条，JSON）", "`{ total, list }`", "超过 10000 条返回 400；返回 JSON 供前端生成 XLSX，不是二进制流。")
add_meta("POST /master-data/change-logs/export-log", "登记主数据变更记录导出日志", "`{ id }`")
add_meta("GET /master-data/roles", "获取角色权限元数据（7 种角色）", "角色数组：`{ roleCode, label, terminal, scope, permissions[] }`")
add_meta("GET /master-data/users", "查询人员账号列表", "用户数组：`{ id, employeeNo, name, roleCode, roleLabel, workshopCode, workshopName, allWorkshops, feishuOpenId, enabled, createdAt, updatedAt }`")
add_meta("POST /master-data/users", "新增人员账号", "`UserProfile` 及扩展字段（`enabled/createdAt/updatedAt`）")
add_meta("PATCH /master-data/users/:id", "编辑人员账号", "更新后的用户对象")
add_meta("POST /master-data/users/:id/enable", "启用人员账号", "更新后的用户对象")
add_meta("POST /master-data/users/:id/disable", "停用人员账号", "更新后的用户对象")
add_meta("DELETE /master-data/users/:id", "物理删除人员账号（仅未引用可删）", "`{ ok: true }`", "当前登录账号、最后一个启用管理员、有任务/报工/考勤/异常等业务记录账号返回 400/409 只能停用；成功删除同步清理其会话并写操作日志。")

# 主数据通用 CRUD 元数据
MD_RES = OrderedDict([
    ("products", {
        "label": "产品", "list_q": ["enabled", "query"], "list_shape": "产品数组（`id`, `materialCode`, `name`, `spec`, `unit`, `enabled` 等）",
    }),
    ("processes", {
        "label": "工序", "list_q": ["workshopCode", "enabled", "query"], "list_shape": "工序数组（含 `processCode`, `name`, `workshopCode`, `defaultMachineId`, `standardCapacity`, `allProducts`, `productIds[]`）",
    }),
    ("machines", {
        "label": "机台/线体", "list_q": ["workshopCode", "enabled", "query", "page", "pageSize"], "list_shape": "`{ total, page, pageSize, list }`",
    }),
    ("warehouses", {
        "label": "仓库", "list_q": ["enabled", "query"], "list_shape": "仓库数组（`id`, `code`, `name`, `type`, `isVirtual`, `enabled`, `note` 等）",
    }),
    ("defect-codes", {
        "label": "不良代码", "list_q": ["enabled", "query"], "list_shape": "不良代码数组（`id`, `code`, `name`, `type`, `enabled`）",
    }),
    ("exception-codes", {
        "label": "异常代码", "list_q": ["enabled", "query"], "list_shape": "异常代码数组（`id`, `code`, `name`, `enabled`）",
    }),
])
MD_DTO = {
    "products": ("CreateProductDto", "UpdateProductDto"),
    "processes": ("CreateProcessDto", "UpdateProcessDto"),
    "machines": ("CreateMachineDto", "UpdateMachineDto"),
    "warehouses": ("CreateWarehouseDto", "UpdateWarehouseDto"),
    "defect-codes": ("CreateDefectCodeDto", "UpdateDefectCodeDto"),
    "exception-codes": ("CreateExceptionCodeDto", "UpdateExceptionCodeDto"),
}
for res, cfg in MD_RES.items():
    label = cfg["label"]
    c_dto, u_dto = MD_DTO[res]
    base = f"/master-data/{res}"
    add_meta(f"GET {base}", f"查询{label}列表", cfg["list_shape"], "任意已登录角色可读；写操作仅系统管理员。")
    add_meta(f"POST {base}", f"新增{label}", f"新增后的{label}对象")
    add_meta(f"PATCH {base}/:id", f"编辑{label}", f"更新后的{label}对象")
    add_meta(f"POST {base}/:id/enable", f"启用{label}", f"更新后的{label}对象")
    add_meta(f"POST {base}/:id/disable", f"停用{label}", f"更新后的{label}对象")
    add_meta(f"DELETE {base}/:id", f"物理删除{label}（仅未引用可删）", "`{ ok: true }`", f"未被业务单据引用且删除后仍有启用项时可物理删除并写主数据变更记录（action=delete）与操作日志；被引用或删除后无启用项返回 409 只能停用。")


# ---------------------------------------------------------------------------
# 查询参数定义：key = "METHOD /path" -> list of (name, required, schema, desc)
# ---------------------------------------------------------------------------

QUERIES = OrderedDict()
QUERIES["GET /master-data/products"] = [
    ("enabled", False, boolean("是否启用"), "是否启用（true/false）"),
    ("query", False, string("关键词"), "按编码/名称模糊查询"),
]
QUERIES["GET /master-data/processes"] = [
    ("workshopCode", False, string("车间编码", enum=["CHAO_HAN", "BAN_BAO"]), "车间编码"),
    ("enabled", False, boolean("是否启用"), "是否启用"),
    ("query", False, string("关键词"), "按编码/名称模糊查询"),
]
QUERIES["GET /master-data/machines"] = [
    ("workshopCode", False, string("车间编码", enum=["CHAO_HAN", "BAN_BAO"]), "车间编码"),
    ("enabled", False, boolean("是否启用"), "是否启用"),
    ("query", False, string("关键词"), "按编码/名称模糊查询"),
    ("page", False, integer("页码", minimum=1, default=1), "页码，默认 1"),
    ("pageSize", False, integer("每页条数", minimum=1, maximum=100, default=50), "每页条数，默认 50，最大 100"),
]
QUERIES["GET /master-data/warehouses"] = [
    ("enabled", False, boolean("是否启用"), "是否启用"),
    ("query", False, string("关键词"), "按编码/名称模糊查询"),
]
QUERIES["GET /master-data/defect-codes"] = [
    ("enabled", False, boolean("是否启用"), "是否启用"),
    ("query", False, string("关键词"), "按编码/名称模糊查询"),
]
QUERIES["GET /master-data/exception-codes"] = [
    ("enabled", False, boolean("是否启用"), "是否启用"),
    ("query", False, string("关键词"), "按编码/名称模糊查询"),
]
QUERIES["GET /master-data/change-logs"] = [
    ("entityType", False, string("实体类型"), "实体类型筛选，如 `product` / `process` / `sys_user`"),
    ("query", False, string("关键词"), "按单号/名称/摘要/操作人模糊查询"),
    ("page", False, integer("页码", minimum=1, default=1), "页码，默认 1"),
    ("pageSize", False, integer("每页条数", minimum=1, maximum=100, default=20), "每页条数，默认 20"),
]
QUERIES["GET /master-data/change-logs/export"] = [
    ("entityType", False, string("实体类型"), "实体类型筛选"),
    ("query", False, string("关键词"), "关键词筛选"),
]
QUERIES["GET /master-data/users"] = [
    ("roleCode", False, string("角色编码", enum=list(ROLE_LABELS.keys())), "角色编码"),
    ("workshopCode", False, string("车间编码", enum=["CHAO_HAN", "BAN_BAO"]), "车间编码"),
    ("enabled", False, boolean("是否启用"), "是否启用"),
    ("query", False, string("关键词"), "按工号/姓名/OpenID 模糊查询"),
]
QUERIES["GET /kingdee/orders"] = [
    ("query", False, string("关键词"), "按工单号/物料编码/物料名称模糊查询"),
]
QUERIES["GET /kingdee/work-orders"] = [
    ("query", False, string("关键词"), "按工单号/物料编码/产品名/销售单号模糊查询"),
    ("workshop", False, string("车间名称"), "按车间名称精确筛选，如 `超声焊车间`"),
    ("status", False, string("单据状态"), "按单据状态筛选：A=创建、B=审核中、C=已审核"),
    ("scope", False, string("范围", enum=["mes", "all"], default="mes"), "`mes` 仅 MES 相关车间（默认），`all` 全部车间"),
    ("page", False, integer("页码", minimum=1, default=1), "页码，默认 1"),
    ("pageSize", False, integer("每页条数", minimum=1, maximum=100, default=20), "每页条数，默认 20，最大 100"),
]
QUERIES["GET /kingdee/sync-runs"] = [
    ("limit", False, integer("条数", minimum=1, maximum=200, default=30), "返回最近 N 条工单同步批次，默认 30"),
]
QUERIES["GET /master-data/operation-logs"] = [
    ("module", False, string("模块"), "模块筛选，如 `kingdee` / `master-data` / `manager` 等"),
    ("query", False, string("关键词"), "按对象编号/摘要/操作人/动作模糊查询"),
    ("page", False, integer("页码", minimum=1, default=1), "页码，默认 1"),
    ("pageSize", False, integer("每页条数", minimum=1, maximum=100, default=20), "每页条数，默认 20，最大 100"),
]


# ---------------------------------------------------------------------------
# 路由解析
# ---------------------------------------------------------------------------

def parse_controllers():
    routes = []
    controller_files = []
    for d in sorted(API_MODULES.iterdir()):
        if not d.is_dir():
            continue
        for f in sorted(d.glob("*.controller.ts")):
            controller_files.append(f)

    for p in controller_files:
        s = p.read_text(encoding="utf-8")
        cm = re.search(r"@Controller\(([^)]*)\)", s)
        prefix = ""
        if cm:
            q = re.search(r"['\"]([^'\"]*)['\"]", cm.group(1))
            prefix = q.group(1) if q else ""
        class_block = ""
        if cm:
            mclass = re.search(r"@Controller\([^)]*\)([\s\S]*?)export\s+class", s)
            if mclass:
                class_block = mclass.group(1)
        class_roles = re.findall(r"'([^']+)'", " ".join(re.findall(r"@Roles\(([^)]*)\)", class_block)))
        matches = list(re.finditer(r"@(Get|Post|Put|Patch|Delete)\(([^)]*)\)", s))
        for i, m in enumerate(matches):
            method = m.group(1).upper()
            args = m.group(2).strip()
            path = ""
            if args:
                qq = re.search(r"['\"]([^'\"]*)['\"]", args)
                path = qq.group(1) if qq else ""
            full_path = "/" + "/".join(x.strip("/") for x in [prefix, path] if x)
            if full_path == "/":
                full_path = "/"
            block_end = matches[i + 1].start() if i + 1 < len(matches) else len(s)
            block = s[m.start():block_end]
            pre = s[m.end():m.end() + 0]  # placeholder
            # 方法装饰器可能写在 @Get 前（@Roles / @Public），截取上一个方法结束后的片段
            before_start = matches[i - 1].end() if i > 0 else (cm.end() if cm else 0)
            before = s[before_start:m.start()]
            if "}" in before:
                before = before[before.rfind("}") + 1:]
            decorators = before + "\n" + block[:max(0, block.find("("))] if "(" in block else before + "\n" + block
            public = ("@Public()" in before) or ("@Public()" in block[:300])
            role_lists = re.findall(r"@Roles\(([^)]*)\)", before + "\n" + block[:300])
            roles = []
            if role_lists:
                for r in role_lists:
                    vals = re.findall(r"'([^']+)'", r)
                    if vals:
                        roles = vals
            elif class_roles:
                roles = class_roles
            bm = re.search(r"@Body\(\)\s+\w+\s*:\s*(\w+)", block)
            body = bm.group(1) if bm else None
            key = f"{method} {full_path}"
            module = "openapi" if p.name == "openapi.controller.ts" and not prefix else prefix
            routes.append({
                "method": method,
                "path": full_path,
                "key": key,
                "body": body,
                "file": str(p.relative_to(ROOT)),
                "prefix": prefix,
                "module": module,
            })
    return routes


def route_permission(key, prefix):
    if key in PUBLIC_ROUTES:
        return "public", []
    if key in ANY_AUTH_ROUTES:
        return "any_auth", []
    meta = META.get(key)
    if not meta:
        raise RuntimeError(f"缺少接口元数据：{key}")
    # 从 controller 解析时按前缀/方法自动推断权限；这里与 controller 保持一致
    if prefix == "master-data":
        if key.startswith(("GET /master-data/overview", "GET /master-data/operation-logs", "GET /master-data/change-logs", "GET /master-data/roles", "GET /master-data/users")):
            return "roles", ["admin"]
        if key.startswith(("POST /master-data/", "PATCH /master-data/", "DELETE /master-data/")):
            return "roles", ["admin"]
        return "any_auth", []
    if prefix == "kingdee":
        if key == "GET /kingdee/orders":
            return "roles", ["admin", "manager", "statistician"]
        if key in ("GET /kingdee/work-orders", "GET /kingdee/sync-status"):
            return "roles", ["admin"]
        return "roles", ["admin", "manager"]
    if prefix == "warehouse":
        if key == "GET /warehouse/overview":
            return "roles", ["warehouse", "statistician"]
        return "roles", ["warehouse"]
    if prefix == "quality":
        if key == "GET /quality/overview":
            return "roles", ["quality", "statistician"]
        return "roles", ["quality"]
    if prefix == "returns":
        if key == "GET /returns/overview":
            return "roles", ["quality", "warehouse", "leader"]
        if key == "POST /returns":
            return "roles", ["quality"]
        if key.startswith("POST /returns/:id/confirm"):
            return "roles", ["warehouse"]
        if key.startswith("POST /returns/:id/cancel"):
            return "roles", ["quality", "warehouse"]
        return "roles", ["leader"]
    if prefix in ("worker", "leader", "stats", "manager"):
        return "roles", [prefix if prefix != "stats" else "statistician"]
    if prefix == "auth":
        return "any_auth", []
    if prefix in ("health", "openapi"):
        return "public", []
    if prefix == "":
        return "public", []
    raise RuntimeError(f"无法推断权限：{key}")


def path_to_openapi(path):
    return re.sub(r":([A-Za-z0-9_]+)", r"{\1}", path)


def path_params(path):
    return re.findall(r":([A-Za-z0-9_]+)", path)


def perm_label(scope, roles):
    if scope == "public":
        return "公开"
    if scope == "any_auth":
        return "任意已登录"
    return "、".join(ROLE_LABELS.get(r, r) for r in roles)


def tag_key(prefix):
    if prefix in TAG_OF_PREFIX:
        return TAG_OF_PREFIX[prefix][0]
    return "system"


# ---------------------------------------------------------------------------
# 生成 OpenAPI
# ---------------------------------------------------------------------------

def build_openapi(routes):
    paths = OrderedDict()
    extra_schema_names = set()
    for r in routes:
        key = r["key"]
        meta = META.get(key)
        if not meta:
            raise RuntimeError(f"缺少接口元数据：{key}")
        scope, roles = route_permission(key, r["prefix"])
        oapi_path = path_to_openapi(r["path"])
        pitem = paths.setdefault(oapi_path, OrderedDict())
        op = OrderedDict()
        op["tags"] = [TAG_OF_PREFIX.get(r["module"], ("system", "系统"))[1]]
        op["summary"] = meta["summary"]
        desc_parts = []
        if meta.get("desc"):
            desc_parts.append(meta["desc"])
        desc_parts.append(f"权限：{perm_label(scope, roles)}")
        if meta.get("resp"):
            desc_parts.append(f"成功 data：{meta['resp']}")
        op["description"] = "\n".join(desc_parts)
        op["operationId"] = re.sub(r"[^a-zA-Z0-9]+", "_", f"{r['method']}_{r['path']}").strip("_")
        op["x-mes-roles"] = ["public"] if scope == "public" else (["any_authenticated"] if scope == "any_auth" else roles)
        op["security"] = [] if scope == "public" else [{"cookieAuth": []}]
        params = []
        for pname in path_params(r["path"]):
            if pname == "slot":
                pdesc = "报工时段 `HH:00-HH:00`（需 URL 编码，如 `09%3A00-10%3A00`）"
            elif pname == "no":
                pdesc = "次品单号（如 `CP-0001`）"
            elif pname == "reworkId":
                pdesc = "返工任务 ID（字符串化整型）"
            else:
                pdesc = "资源 ID（字符串化整型）"
            params.append({
                "name": pname, "in": "path", "required": True,
                "schema": {"type": "string"}, "description": pdesc,
            })
        for qname, qreq, qschema, qdesc in QUERIES.get(key, []):
            params.append({
                "name": qname, "in": "query", "required": bool(qreq),
                "schema": qschema, "description": qdesc,
            })
        if params:
            op["parameters"] = params
        if r["body"]:
            if r["body"] not in SCHEMAS:
                raise RuntimeError(f"请求体 DTO 未定义：{r['body']}（{key}）")
            op["requestBody"] = {
                "required": True,
                "content": {"application/json": {"schema": {"$ref": f"#/components/schemas/{r['body']}"}}},
            }
        if key == "GET /openapi.json":
            resp_schema = {"type": "object", "additionalProperties": True, "description": "OpenAPI 3.0.3 JSON"}
        else:
            resp_schema = {"$ref": "#/components/schemas/ApiEnvelope"}
        responses = {
            "200": {
                "description": "成功（统一响应包络；openapi.json 除外）",
                "content": {"application/json": {"schema": resp_schema}},
            }
        }
        errs = ["400", "500"] if scope == "public" else ["400", "401", "403", "500"]
        for code in errs:
            responses[code] = {
                "description": {
                    "400": "参数校验失败或业务规则不满足",
                    "401": "未登录或会话失效",
                    "403": "当前账号无权访问该功能",
                    "500": "服务器内部错误",
                }[code],
                "content": {"application/json": {"schema": {"$ref": "#/components/schemas/ApiError"}}},
            }
        op["responses"] = responses
        pitem[r["method"].lower()] = op
    spec = OrderedDict([
        ("openapi", "3.0.3"),
        ("info", OrderedDict([
            ("title", "MES v0.5 API"),
            ("version", VERSION),
            ("description", "MES v0.5 系统对外 API 契约。统一前缀 /api/v1；默认使用 HttpOnly Cookie 会话认证（mes_v05_sid）。当前飞书 OAuth 登录为占位（501），本地演示可用 AUTH_MODE=mock + /auth/mock-login。"),
        ])),
        ("servers", [
            {"url": "http://127.0.0.1:3000/api/v1", "description": "本机 API"},
            {"url": "http://{host}:3000/api/v1", "description": "局域网/其他主机（将 host 替换为服务器 IP）",
             "variables": {"host": {"default": "192.168.1.100"}}},
            {"url": "/api/v1", "description": "反向代理同源部署（生产推荐 HTTPS）"},
        ]),
        ("tags", [{"name": v[1]} for k, v in TAG_OF_PREFIX.items() if k not in ("openapi",)]),
        ("paths", paths),
        ("components", OrderedDict([
            ("securitySchemes", {"cookieAuth": {"type": "apiKey", "in": "cookie", "name": "mes_v05_sid", "description": "登录成功后写入的 HttpOnly 会话 Cookie；默认 12 小时有效（SESSION_TTL_HOURS 可调）。"}}),
            ("schemas", OrderedDict([
                ("ApiEnvelope", API_ENVELOPE_SCHEMA),
                ("ApiError", API_ERROR_SCHEMA),
                ("UserProfile", USER_PROFILE_SCHEMA),
                *SCHEMAS.items(),
            ])),
        ])),
    ])
    return spec


# ---------------------------------------------------------------------------
# 生成 Markdown
# ---------------------------------------------------------------------------

def md_type_of_schema(schema):
    if "$ref" in schema:
        return schema["$ref"].split("/")[-1]
    t = schema.get("type")
    if t == "array":
        return md_type_of_schema(schema.get("items", {})) + "[]"
    if t is None:
        return "any"
    return {"integer": "int", "string": "string", "boolean": "boolean", "object": "object"}.get(t, t)


def md_escape(s):
    return str(s).replace("|", "\\|").replace("\n", " ")


def build_markdown(routes, spec):
    lines = []
    add = lines.append
    add("# MES v0.5 API 接口契约")
    add("")
    add(f"> 版本：v{VERSION}（管理员增强基线） · 生成日期：{TODAY} · 路由数：{len(routes)}")
    add(">")
    add("> 本文件由 `scripts/generate-api-contract.py` 从 controller/DTO 元数据生成；OpenAPI 文件见 `docs/05-API契约/openapi.json`，运行时可通过 `GET /api/v1/openapi.json` 获取。")
    add("")
    add("## 1. 接入概览")
    add("")
    add("| 项目 | 说明 |")
    add("| --- | --- |")
    add("| 协议 | HTTP/HTTPS + JSON（UTF-8） |")
    add("| 基础路径 | `/api/v1`（全局前缀） |")
    add("| 本机地址 | `http://127.0.0.1:3000/api/v1` |")
    add("| 局域网地址 | `http://<服务器IP>:3000/api/v1`（API 监听 `0.0.0.0:${PORT:-3000}`，需放通 3000 端口） |")
    add("| 同源/反代部署 | `https://<域名>/api/v1`（推荐生产由 Nginx 反向代理并启用 HTTPS） |")
    add("| 在线契约 | `GET /api/v1/openapi.json`（OpenAPI 3.0.3，可直接导入 Apifox/Postman/Swagger UI） |")
    add("| 后端技术栈 | NestJS 11 + Prisma 6；统一响应包络 + 全局异常过滤器 + 请求 ID |")
    add("| CORS | `origin: true, credentials: true`（回显请求 Origin；携带 Cookie 时前端需设置 `credentials: 'include'`） |")
    add("| 内容类型 | 请求体 `Content-Type: application/json`；响应 `application/json; charset=utf-8` |")
    add("")
    add("## 2. 认证与权限")
    add("")
    add("### 2.1 当前认证方式（会话 Cookie）")
    add("")
    add("- 登录成功后写入 HttpOnly Cookie，默认名 `mes_v05_sid`（`COOKIE_NAME` 可覆盖），`SameSite=Lax`，默认 12 小时（`SESSION_TTL_HOURS`）。")
    add("- 后续请求由浏览器自动携带 Cookie；命令行/脚本用 Cookie Jar（如 `curl -b cookies.txt -c cookies.txt`）或 HTTP 会话对象保存。")
    add("- 服务端只在 `sys_session` 保存会话哈希；退出登录、账号停用、会话过期后继续请求返回 HTTP 401。")
    add("- 当前为演示登录模式：`.env` 中 `AUTH_MODE=mock` 时，`POST /auth/mock-login` 传 `employeeNo` 即可登录；`AUTH_MODE` 非 `mock` 时该接口不可用。")
    add("- **飞书 OAuth 尚未完成**：`GET /auth/feishu/url` 仅拼装授权地址（缺配置返回 503），`GET /auth/feishu/callback` 当前固定返回 501；`sys_user.feishu_open_id` 字段已存在但尚未参与登录。")
    add("- **未提供独立 API Token / AppKey / AK-SK 机制**：外部系统联调目前只能复用 mock 登录获取 Cookie；正式机器对接需在飞书登录/令牌方案确定后另行设计，不能假设生产账号密码可登录。")
    add("- 安全提醒：当前跨域配置回显任意 Origin 且 Cookie 未强制 HTTPS（`COOKIE_SECURE=false`）；仅建议内网/本机联调，公网暴露前必须启用 HTTPS、`COOKIE_SECURE=true` 并收紧 CORS 白名单。")
    add("")
    add("### 2.2 角色列表")
    add("")
    add("| 角色编码 | 中文名 | 说明 |")
    add("| --- | --- | --- |")
    for code, label in ROLE_LABELS.items():
        add(f"| `{code}` | {label} | 对应角色守卫允许访问本模块接口 |")
    add("")
    add("### 2.3 权限规则")
    add("")
    add("- 全局启用会话守卫 + 角色守卫：未登录 401，角色不匹配 403（`当前账号无权访问该功能`）。")
    add("- 标注“公开”的接口无需 Cookie；标注“任意已登录”的接口要求有效会话但不限角色。")
    add("- 部分查询接口（如 `GET /master-data/*`）代码只校验登录，不限角色；页面实际仅管理员使用。")
    add("- `GET /warehouse/overview` 与 `GET /quality/overview` 额外允许统计员只读。")
    add("- `GET /returns/overview` 允许品质员/仓储员/班组长，按角色返回各自视角；写接口按模块限定单一角色或品质/仓储共用撤回。")
    add("")
    add("## 3. 通用协议")
    add("")
    add("### 3.1 统一响应包络")
    add("")
    add("除 `GET /api/v1/openapi.json` 返回原始 OpenAPI JSON 外，所有接口均返回：")
    add("")
    add("```json")
    add('{"code": 0, "message": "ok", "data": {}, "requestId": "..."}')
    add("```")
    add("")
    add("| 字段 | 类型 | 说明 |")
    add("| --- | --- | --- |")
    add("| `code` | int | 成功恒为 `0`；失败时等于 HTTP 状态码 |")
    add("| `message` | string | 成功为 `ok`；失败为中文错误信息 |")
    add("| `data` | any | 业务数据，结构见各接口说明 |")
    add("| `requestId` | string | 请求追踪 ID，与响应头 `X-Request-Id` 一致 |")
    add("")
    add("### 3.2 错误响应")
    add("")
    add("```json")
    add('{"code": 400, "message": "参数校验失败：...", "details": [...], "requestId": "..."}')
    add("```")
    add("")
    add("| HTTP / code | 含义 |")
    add("| --- | --- |")
    add("| 400 | 参数校验失败或业务规则不满足（错误信息为中文；`ValidationPipe` 多条错误用 `；` 拼接，`details` 保留数组） |")
    add("| 401 | 未登录、Cookie 缺失、会话过期/被撤销、账号停用 |")
    add("| 403 | 当前账号无权访问该功能（角色不符） |")
    add("| 404 | 资源不存在 |")
    add("| 409 | 业务冲突（重复编码/工号、状态不允许等） |")
    add("| 500 | 服务器内部错误 |")
    add("| 503 | 服务不可用（数据库不可用、飞书未配置登录 URL） |")
    add("")
    add("### 3.3 请求 ID 与 CORS")
    add("")
    add("- 请求可带 `X-Request-Id`（≤64 字符），否则服务端生成 UUID；响应头 `X-Request-Id` 按原值回写，响应体 `requestId` 同步。")
    add("- 跨域带 Cookie 请求时，前端 `fetch` 需设置 `credentials: 'include'`；服务端 `enableCors({ origin: true, credentials: true })` 回显 Origin。")
    add("")
    add("### 3.4 数据类型约定")
    add("")
    add("- 所有 BigInt 主键/ID 经统一序列化转为**字符串**（如 `\"12\"`）；提交 ID 时同样传字符串。")
    add("- 时间字段为 ISO 8601 字符串；业务日期 `bizDate` 为 `YYYY-MM-DD`。")
    add("- 演示/测试环境可通过 `APP_FAKE_NOW` 固定业务时间（例如 `2026-12-15T09:00:00+08:00`），所有业务日期与统计口径随该时间变化。")
    add("- 写接口无幂等键（Idempotency-Key）；`POST` 创建/确认等操作请勿盲目重试，失败后先查询总览确认状态。")
    add("")
    add("## 4. 快速开始（本机 mock 演示）")
    add("")
    add("1）查询演示账号：")
    add("")
    add("```bash")
    add("curl http://127.0.0.1:3000/api/v1/auth/mock-accounts")
    add("```")
    add("")
    add("2）用员工账号登录并保存 Cookie（PowerShell 可用 `curl.exe`；HTTP 工具均可）：")
    add("")
    add("```bash")
    add("curl -c cookies.txt -H \"Content-Type: application/json\" \\")
    add("  -d '{\"employeeNo\":\"1024\"}' \\")
    add("  http://127.0.0.1:3000/api/v1/auth/mock-login")
    add("```")
    add("")
    add("3）携带 Cookie 调用业务接口：")
    add("")
    add("```bash")
    add("curl -b cookies.txt http://127.0.0.1:3000/api/v1/auth/me")
    add("curl -b cookies.txt http://127.0.0.1:3000/api/v1/worker/overview")
    add("```")
    add("")
    add("4）切换其他角色时，请使用新的 Cookie Jar 重新登录对应工号（不要把不同角色的 Cookie 混用）：")
    add("")
    add("```bash")
    add("curl -c cookies-leader.txt -H \"Content-Type: application/json\" \\")
    add("  -d '{\"employeeNo\":\"2001\"}' http://127.0.0.1:3000/api/v1/auth/mock-login")
    add("curl -b cookies-leader.txt http://127.0.0.1:3000/api/v1/leader/overview")
    add("```")
    add("")
    add("5）退出登录：")
    add("")
    add("```bash")
    add("curl -X POST -b cookies.txt http://127.0.0.1:3000/api/v1/auth/logout")
    add("```")
    add("")
    add("演示账号（seed 预置，仅本地 mock 模式有效）：")
    add("")
    add("| 角色 | 工号 | 姓名 | 车间 |")
    add("| --- | --- | --- | --- |")
    add("| 员工 | 1024 / 1025 | 李四（超焊）/ 王五（板包） | 超焊 / 板包 |")
    add("| 班组长 | 2001 / 2002 | 张三（超焊）/ 郑十（板包） | 超焊 / 板包 |")
    add("| 品质员 | 3001 | 孙七 | 全车间 |")
    add("| 仓储员 | 3002 | 吴九 | 全车间 |")
    add("| 统计员 | 3003 | 赵六 | 全车间 |")
    add("| 主管 | 3004 | 周八 | 全车间 |")
    add("| 管理员 | 9001 | 系统管理员 | 全系统 |")
    add("")
    add("> 完整演示账号以 `GET /auth/mock-accounts` 实际返回为准；执行 `pnpm --filter @mes-v05/api prisma:seed` 会重置演示库状态。")
    add("")
    add("## 5. 业务主链路")
    add("")
    add("1. **主管排产**：`GET /manager/overview` 查看工单缓存 → `POST /manager/schedules` 新建排产 → `POST /manager/schedules/:id/issue` 下发。")
    add("2. **班组长接单与派工**：`POST /leader/schedules/:id/receive` 接收 → `POST /leader/dispatch` 派工 → 可 `POST /leader/tasks/:id/withdraw` 撤回。")
    add("3. **员工 H5 报工**：`POST /worker/attendance`（start）→ `POST /worker/tasks/:id/start` → `PUT /worker/tasks/:id/hourly` 小时报工/次品 → `POST /worker/tasks/:id/finish` → `POST /worker/tasks/:id/submit` 提交总报；期间可 `POST /worker/logistics` 登记领料/退料/入库，`POST /worker/defects` 登记次品。")
    add("4. **班组长复核**：`POST /leader/reports/:id/confirm` 确认或 `POST /leader/reports/:id/return` 退回；`POST /leader/schedules/:id/complete` 完工结单。")
    add("5. **品质与仓储**：品质 `POST /quality/defects/:no/receive` 接收 → `POST /quality/defects/:no/judge` 判定；`POST /quality/inspections` 登记首样/复检；仓储 `POST /warehouse/logistics/:id/confirm|reject|void|difference`、`POST /warehouse/batches/generate`、`POST /warehouse/exports` 生成 WMS 导出数据。")
    add("6. **统计复核与台账**：`GET /stats/overview` → `POST /stats/reports/batch-review` / `review` / `return` / `edit`；`POST /stats/exports` 登记导出。")
    add("7. **退货返工闭环**：品质 `POST /returns` 创建退货单（同时生成品质异常）→ 仓储 `POST /returns/:id/confirm` 确认（已入 WMS 必填线下冲减结果/备注）或品质/仓储 `POST /returns/:id/cancel` 撤回/驳回 → 班组长 `POST /returns/:id/rework` 派返工（可 `POST /returns/rework/:reworkId/cancel` 取消后重派）→ 员工 `POST /worker/rework/:id/start|finish` 完成 → 主管 `POST /manager/exceptions/:id/close` 关闭异常（未完成返工会被拦截）。")
    add("")
    add("## 6. 接口清单")
    add("")
    add("> 路径保留 Nest 参数写法（`:id`），OpenAPI 中已转换为 `{id}`；除 `GET /openapi.json` 外，成功响应均为统一包络，下表的“响应 data”描述包络内 `data`。")
    add("")
    grouped = OrderedDict()
    for tag_key_, tag_name in TAG_OF_PREFIX.values():
        if tag_key_ not in grouped:
            grouped[tag_key_] = {"name": tag_name, "routes": []}
    for r in routes:
        tk = tag_key(r["module"])
        if tk not in grouped:
            grouped[tk] = {"name": TAG_OF_PREFIX.get(r["module"], ("", r["module"]))[1], "routes": []}
        grouped[tk]["routes"].append(r)
    idx = 1
    for tk, grp in grouped.items():
        if not grp["routes"]:
            continue
        add(f"### 6.{idx} {grp['name']}")
        add("")
        add("| 方法 | 路径 | 权限 | 说明 | 请求参数/请求体 | 响应 data |")
        add("| --- | --- | --- | --- | --- | --- |")
        for r in grp["routes"]:
            key = r["key"]
            scope, roles = route_permission(key, r["prefix"])
            meta = META[key]
            req_parts = []
            pp = path_params(r["path"])
            if pp:
                req_parts.append("路径：" + "、".join(f"`{x}`" for x in pp))
            qs = QUERIES.get(key, [])
            if qs:
                req_parts.append("查询：" + "、".join(f"`{q[0]}`" for q in qs))
            if r["body"]:
                req_parts.append(f"Body：`{r['body']}`")
            req_text = "；".join(req_parts) if req_parts else "—"
            add(f"| `{r['method']}` | `{r['path']}` | {perm_label(scope, roles)} | {md_escape(meta['summary'])} | {md_escape(req_text)} | {md_escape(meta['resp'])} |")
        add("")
        idx += 1

    add("## 7. 请求体模型（DTO）")
    add("")
    add("> 字段约束来自 class-validator DTO；`unknown` 字段由 service 做业务校验。所有请求体均为 JSON 对象。")
    add("")
    for name, schema in SCHEMAS.items():
        if name == "SaveHourlyDefectDto":
            continue
        add(f"### {name}")
        add("")
        add("| 字段 | 类型 | 必填 | 说明 |")
        add("| --- | --- | --- | --- |")
        props = schema.get("properties", {})
        req = set(schema.get("required", []))
        # map field descriptions from schema directly
        for fname, fschema in props.items():
            ftype = md_type_of_schema(fschema)
            fdesc = fschema.get("description", "")
            # 补充约束
            extra = []
            if "enum" in fschema:
                extra.append("枚举：" + " / ".join(f"`{x}`" for x in fschema["enum"]))
            if "minLength" in fschema:
                extra.append(f"最小长度 {fschema['minLength']}")
            if "maxLength" in fschema:
                extra.append(f"最大长度 {fschema['maxLength']}")
            if "minimum" in fschema:
                extra.append(f"最小值 {fschema['minimum']}")
            if "maximum" in fschema:
                extra.append(f"最大值 {fschema['maximum']}")
            if "pattern" in fschema and fschema.get("type") == "string":
                extra.append(f"格式 `{fschema['pattern']}`")
            if "minItems" in fschema:
                extra.append(f"最少 {fschema['minItems']} 条")
            if "maxItems" in fschema:
                extra.append(f"最多 {fschema['maxItems']} 条")
            if fschema.get("type") == "array" and fschema.get("items", {}).get("$ref"):
                extra.append("元素结构：" + fschema["items"]["$ref"].split("/")[-1])
            desc = fdesc + (("；" + "，".join(extra)) if extra else "")
            add(f"| `{fname}` | `{ftype}` | {'是' if fname in req else '否'} | {md_escape(desc)} |")
        add("")
    # hourly defect sub schema
    sub = SCHEMAS["SaveHourlyDefectDto"]
    add("### SaveHourlyDto.defects[]（SaveHourlyDefectDto）")
    add("")
    add("| 字段 | 类型 | 必填 | 说明 |")
    add("| --- | --- | --- | --- |")
    req = set(sub.get("required", []))
    for fname, fschema in sub["properties"].items():
        add(f"| `{fname}` | `{md_type_of_schema(fschema)}` | {'是' if fname in req else '否'} | {md_escape(fschema.get('description',''))} |")
    add("")
    add("## 8. 响应数据结构与示例")
    add("")
    add("### 8.1 UserProfile")
    add("")
    add("| 字段 | 类型 | 说明 |")
    add("| --- | --- | --- |")
    for fname, fschema in USER_PROFILE_SCHEMA["properties"].items():
        add(f"| `{fname}` | `{md_type_of_schema(fschema)}` | {md_escape(fschema.get('description',''))} |")
    add("")
    add("### 8.2 各角色 overview 顶层字段")
    add("")
    add("| 接口 | 顶层字段（data） |")
    add("| --- | --- |")
    add("| `GET /worker/overview` | `date, now, clockMin, user, rules, attendance, tasks, defectReports, defectCodes, logistics, reworkTasks` |")
    add("| `GET /leader/overview` | `date, now, user, pendingSchedules, acceptedSchedules, tasks, team, pendingReports, machines` |")
    add("| `GET /quality/overview` | `date, bizDate, now, defects, inspections, tasks` |")
    add("| `GET /warehouse/overview` | `user, date, bizDate, now, logs, batches, currentBatchNo, nextBatchNo, dailyExport, dailyRowsCount, masterCount, flows` |")
    add("| `GET /returns/overview` | `date, now, user, stats, returns, eligibleTasks, defectCodes, workers` |")
    add("| `GET /stats/overview` | `date, now, user, metrics, reports, tasks, schedules, attendance, exceptions, ledgers` |")
    add("| `GET /manager/overview` | `user, bizDate, now, leaders, products, schedules, orders, sync, exceptions, metrics, taskStatusCounts, dashboard` |")
    add("")
    add("各角色写操作成功后通常直接返回该角色完整刷新后的 overview（退货/品质/统计等会额外附带 `lastXxx` 操作结果字段，见第 6 节接口说明）。")
    add("")
    add("### 8.3 示例")
    add("")
    add("**健康检查**")
    add("")
    add("```json")
    add(json.dumps({
        "code": 0, "message": "ok",
        "data": {"status": "ok", "db": "up", "version": VERSION, "time": "2026-12-15T09:00:00.000+08:00", "bizDate": "2026-12-15", "authMode": "mock"},
        "requestId": "1b0c9c8e-1b2c-4b7a-9f0e-6d5c4b3a2f10"
    }, ensure_ascii=False, indent=2))
    add("```")
    add("")
    add("**mock 登录**")
    add("")
    add("```json")
    add(json.dumps({
        "code": 0, "message": "ok",
        "data": {
            "user": {"id": "1", "employeeNo": "1024", "name": "李四", "roleCode": "worker", "roleLabel": "员工", "workshopCode": "CHAO_HAN", "workshopName": "超焊车间", "allWorkshops": False},
            "expiresAt": "2026-12-15T21:00:00.000+08:00"
        },
        "requestId": "..."
    }, ensure_ascii=False, indent=2))
    add("```")
    add("")
    add("**错误响应（角色不符 / 未登录）**")
    add("")
    add("```json")
    add(json.dumps({"code": 403, "message": "当前账号无权访问该功能", "requestId": "..."}, ensure_ascii=False, indent=2))
    add("```")
    add("")
    add("**仓储导出（POST /warehouse/exports 的 data 摘要）**")
    add("")
    add("```json")
    add(json.dumps({
        "exportType": "daily", "fileName": "MES-WMS当日总表-20261215.xlsx",
        "sheets": [{"name": "WMS当日总表", "head": ["..."], "rows": ["..."]}],
        "sheetCount": 8, "sourceRows": 12, "sheetRows": 30, "batchCount": 1,
        "exportedAt": "09:05", "exportedBy": "吴九", "overview": {"date": "2026-12-15", "logs": ["..."]}
    }, ensure_ascii=False, indent=2))
    add("```")
    add("")
    add("### 8.4 导出接口说明（均非二进制下载）")
    add("")
    add("- `POST /warehouse/exports`：返回 `{ fileName, sheets[], ... , overview }` JSON，由前端生成 XLSX 并触发浏览器下载；同时写 `wms_export_record` 并更新批次状态。")
    add("- `GET /master-data/change-logs/export`：返回 `{ total, list }` JSON（最多 10000 条，超出 400），由前端生成 XLSX。")
    add("- `POST /master-data/change-logs/export-log` 与 `POST /stats/exports`：仅登记导出日志，返回 `{ id }`，不返回文件内容。")
    add("")
    add("### 8.5 主要业务对象字段提示")
    add("")
    add("| 对象 | 关键字段 |")
    add("| --- | --- |")
    add("| 工单缓存 | `id, orderNo, materialCode, materialName, workshopCode, plannedQty, completedQty, remainingQty, orderStatus, dueDate, planStartAt, planFinishAt, rawPayload, syncedAt` |")
    add("| 同步记录 | `id, runNo, triggerType, resource, status, totalCount, successCount, failedCount, errorSummary, errors, startedAt, finishedAt, operatorId, createdAt` |")
    add("| 主数据启动包 | `workshops, products, processes, machines, warehouses, defectCodes, exceptionCodes` |")
    add("| 角色元数据 | `roleCode, label, terminal, scope, permissions[]` |")
    add("| 用户列表项 | `id, employeeNo, name, roleCode, roleLabel, workshopCode, workshopName, allWorkshops, feishuOpenId, enabled, createdAt, updatedAt` |")
    add("| 变更记录列表 | `total, page, pageSize, list[]`；列表项含 `id, entityType, entityId, entityNo, entityName, workshopCode, action, changes, summary, operatorId, operatorName, createdAt, entityTypeLabel` |")
    add("| 退货单（ReturnsOverview.returns） | 含退货单号、状态、数量、原因、原任务/原物流、品质异常号、返工任务状态及 WMS 线下冲减结果/备注 |")
    add("")
    add("## 9. 权限矩阵（按模块）")
    add("")
    add("| 模块 | 可访问角色（含只读） | 说明 |")
    add("| --- | --- | --- |")
    mod_rows = [
        ("系统与契约", "公开", "`/health`、`/openapi.json`"),
        ("认证", "公开 + 任意已登录", "登录相关公开；`me` 需登录；mock-login 仅 mock 模式"),
        ("员工 H5", "员工（worker）", "全部接口仅员工角色"),
        ("班组长", "班组长（leader）", "全部接口仅班组长角色"),
        ("品质", "品质员（quality）；总览允许统计员只读", "写操作仅品质员"),
        ("仓储", "仓储员（warehouse）；总览允许统计员只读", "写操作仅仓储员"),
        ("退货返工", "品质员 / 仓储员 / 班组长", "按接口细分：创建/撤回归品质，确认/驳回归仓储，派返工/取消归班组长"),
        ("统计", "统计员（statistician）", "全部接口仅统计员"),
        ("主管", "主管（manager）", "全部接口仅主管"),
        ("金蝶缓存", "管理员 / 主管 / 统计员（工单查询）；管理员 / 主管（同步记录与刷新）", "见各接口权限列"),
        ("主数据与管理员", "查询任意已登录；写操作仅管理员", "部分查询仅管理员（变更记录、角色、人员）"),
    ]
    for a, b, c in mod_rows:
        add(f"| {a} | {b} | {md_escape(c)} |")
    add("")
    add("## 10. 环境变量与联调注意")
    add("")
    add("| 变量 | 默认/说明 |")
    add("| --- | --- |")
    add("| `PORT` | API 监听端口，默认 `3000` |")
    add("| `DATABASE_URL` | MySQL Prisma 连接串（演示/开发数据库） |")
    add("| `AUTH_MODE` | `mock` 才开放 `/auth/mock-login` 演示登录 |")
    add("| `COOKIE_NAME` | 会话 Cookie 名，默认 `mes_v05_sid` |")
    add("| `SESSION_TTL_HOURS` | 会话有效小时数，默认 `12` |")
    add("| `COOKIE_SECURE` | 是否仅 HTTPS 发送 Cookie；生产应设 `true` |")
    add("| `FEISHU_APP_ID` / `FEISHU_APP_SECRET` / `FEISHU_OAUTH_REDIRECT_URI` | 飞书 OAuth 配置；当前回调未实现 |")
    add("| `APP_FAKE_NOW` | 固定业务时间（用于演示/回归） |")
    add("| `KINGDEE_MODE` | `mock` 时 `/kingdee/sync` 不连接真实金蝶 |")
    add("")
    add("**联调注意**：")
    add("")
    add("1. 不要把不同角色的 Cookie 放在同一个 Cookie Jar；不同账号分别登录。")
    add("2. 业务行为以 `docs/00-v0.5新基线文档/` 的 PRD 与数据库表结构为准（不沿用旧日锁/旧补录审批/旧改数审批/旧绿色皮肤等旧基线规则）。")
    add("3. 写操作通常返回完整 overview，前端可直接全量刷新；第三方只需提取所需字段。")
    add("4. 本契约如实反映当前实现：飞书 OAuth 未完成、无独立 API Token、导出接口返回 JSON 非文件流。")
    add("")
    add("## 11. 版本与变更约定")
    add("")
    add("- API 前缀 `/api/v1`；破坏性变更应新增 `/api/v2` 并在本文件记录。")
    add("- 新增/修改接口时：更新 controller/DTO → 在 `scripts/generate-api-contract.py` 补充元数据 → 运行脚本生成 Markdown/OpenAPI → 同步本文档与 06 索引、飞书并提交 Git。")
    add("- OpenAPI 文件位置：`docs/05-API契约/openapi.json`；运行时地址：`GET /api/v1/openapi.json`。")
    add("")
    return "\n".join(lines)


def main():
    routes = parse_controllers()
    # 依模块顺序排序
    order_prefix = list(TAG_OF_PREFIX.keys())
    routes.sort(key=lambda r: (order_prefix.index(r["module"]) if r["module"] in order_prefix else 99,))
    for r in routes:
        if r["key"] not in META:
            raise RuntimeError(f"缺少接口元数据：{r['key']}（{r['file']}）")
    spec = build_openapi(routes)
    md = build_markdown(routes, spec)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    SRC_SPEC.parent.mkdir(parents=True, exist_ok=True)
    md_path = OUT_DIR / "MES-v0.5-API接口契约.md"
    spec_path = OUT_DIR / "openapi.json"
    md_path.write_text(md + "\n", encoding="utf-8")
    spec_text = json.dumps(spec, ensure_ascii=False, indent=2) + "\n"
    spec_path.write_text(spec_text, encoding="utf-8")
    SRC_SPEC.write_text(spec_text, encoding="utf-8")
    print(f"routes: {len(routes)}")
    print(f"written: {md_path}")
    print(f"written: {spec_path}")
    print(f"written: {SRC_SPEC}")


if __name__ == "__main__":
    main()