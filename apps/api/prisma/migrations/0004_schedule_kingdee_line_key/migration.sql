-- 主管排产按金蝶工单明细行绑定：保留 kingdee_order_no 展示工单号，新增 kingdee_line_key 精确关联缓存行
ALTER TABLE `production_schedule` ADD COLUMN `kingdee_line_key` VARCHAR(128) NULL;

CREATE INDEX `production_schedule_kingdee_line_key_idx` ON `production_schedule`(`kingdee_line_key`);