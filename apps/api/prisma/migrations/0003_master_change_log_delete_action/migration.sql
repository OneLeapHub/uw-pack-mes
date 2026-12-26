-- 主数据变更记录动作放宽：支持删除（delete）
-- 背景：管理员 6 类字典页签新增“删除”，未引用记录物理删除时写 master_change_log(action='delete')；
-- 原 0001_init 的 chk_mcl_action 仅允许 create/update/enable/disable/import，需补充 delete。
-- operation_log.result 约束为 success/fail，金蝶同步失败审计统一写 fail（不使用 failed）。
-- 兼容说明：`DROP CONSTRAINT` 同时受 MySQL 8.0.19+ 与 MariaDB（沙箱内嵌库）支持；不使用 MySQL 专有的 `DROP CHECK`。
ALTER TABLE `master_change_log` DROP CONSTRAINT `chk_mcl_action`;
ALTER TABLE `master_change_log` ADD CONSTRAINT `chk_mcl_action` CHECK (`action` IN ('create','update','enable','disable','import','delete'));