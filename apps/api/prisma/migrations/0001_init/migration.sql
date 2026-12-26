-- CreateTable
CREATE TABLE `workshop` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(32) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `sort_no` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `workshop_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_user` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `employee_no` VARCHAR(32) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `role_code` VARCHAR(32) NOT NULL,
    `workshop_code` VARCHAR(32) NULL,
    `all_workshops` BOOLEAN NOT NULL DEFAULT false,
    `feishu_open_id` VARCHAR(64) NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `sys_user_employee_no_key`(`employee_no`),
    UNIQUE INDEX `sys_user_feishu_open_id_key`(`feishu_open_id`),
    INDEX `sys_user_role_code_workshop_code_idx`(`role_code`, `workshop_code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_session` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `session_id` VARCHAR(64) NOT NULL,
    `user_id` BIGINT UNSIGNED NOT NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `revoked_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `sys_session_session_id_key`(`session_id`),
    INDEX `sys_session_user_id_idx`(`user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `product` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `material_code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `spec` VARCHAR(128) NULL,
    `unit` VARCHAR(16) NOT NULL DEFAULT '件',
    `source` VARCHAR(32) NOT NULL DEFAULT 'manual',
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `kingdee_updated_at` DATETIME(3) NULL,
    `created_by` BIGINT UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `product_material_code_key`(`material_code`),
    INDEX `product_enabled_name_idx`(`enabled`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `process` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `process_code` VARCHAR(32) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `workshop_code` VARCHAR(32) NOT NULL,
    `default_machine_id` BIGINT UNSIGNED NULL,
    `standard_capacity` INTEGER UNSIGNED NOT NULL DEFAULT 120,
    `all_products` BOOLEAN NOT NULL DEFAULT false,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `sort_no` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `process_workshop_code_enabled_sort_no_idx`(`workshop_code`, `enabled`, `sort_no`),
    UNIQUE INDEX `process_workshop_code_process_code_key`(`workshop_code`, `process_code`),
    UNIQUE INDEX `process_workshop_code_name_key`(`workshop_code`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `process_product` (
    `process_id` BIGINT UNSIGNED NOT NULL,
    `product_id` BIGINT UNSIGNED NOT NULL,

    PRIMARY KEY (`process_id`, `product_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `machine_line` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `workshop_code` VARCHAR(32) NOT NULL,
    `code` VARCHAR(32) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `line_type` VARCHAR(32) NOT NULL DEFAULT 'machine',
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `sort_no` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `machine_line_workshop_code_enabled_idx`(`workshop_code`, `enabled`),
    UNIQUE INDEX `machine_line_workshop_code_code_key`(`workshop_code`, `code`),
    UNIQUE INDEX `machine_line_workshop_code_name_key`(`workshop_code`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `warehouse` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(32) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `type` VARCHAR(32) NOT NULL,
    `is_virtual` BOOLEAN NOT NULL DEFAULT false,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `note` VARCHAR(255) NULL,
    `sort_no` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `warehouse_code_key`(`code`),
    UNIQUE INDEX `warehouse_name_key`(`name`),
    INDEX `warehouse_enabled_sort_no_idx`(`enabled`, `sort_no`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `defect_code` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(32) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `type` VARCHAR(32) NOT NULL DEFAULT 'general',
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `sort_no` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `defect_code_code_key`(`code`),
    UNIQUE INDEX `defect_code_name_key`(`name`),
    INDEX `defect_code_enabled_idx`(`enabled`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `exception_code` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(32) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `sort_no` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `exception_code_code_key`(`code`),
    UNIQUE INDEX `exception_code_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `small_process_recent` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `workshop_code` VARCHAR(32) NOT NULL,
    `big_process_code` VARCHAR(32) NOT NULL,
    `display_name` VARCHAR(64) NOT NULL,
    `normalized_name` VARCHAR(64) NOT NULL,
    `use_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `last_used_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `small_process_recent_workshop_code_big_process_code_last_use_idx`(`workshop_code`, `big_process_code`, `last_used_at`),
    UNIQUE INDEX `small_process_recent_workshop_code_big_process_code_normaliz_key`(`workshop_code`, `big_process_code`, `normalized_name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `kingdee_order_cache` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `order_no` VARCHAR(32) NOT NULL,
    `material_code` VARCHAR(64) NOT NULL,
    `material_name` VARCHAR(128) NOT NULL,
    `workshop_code` VARCHAR(32) NOT NULL,
    `planned_qty` INTEGER UNSIGNED NOT NULL,
    `completed_qty` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `remaining_qty` INTEGER UNSIGNED NOT NULL,
    `order_status` VARCHAR(32) NOT NULL,
    `due_date` DATE NULL,
    `plan_start_at` DATETIME(3) NULL,
    `plan_finish_at` DATETIME(3) NULL,
    `raw_payload` JSON NULL,
    `synced_at` DATETIME(3) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `kingdee_order_cache_order_no_key`(`order_no`),
    INDEX `kingdee_order_cache_order_status_due_date_idx`(`order_status`, `due_date`),
    INDEX `kingdee_order_cache_material_code_workshop_code_idx`(`material_code`, `workshop_code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `kingdee_sync_run` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `run_no` VARCHAR(32) NOT NULL,
    `trigger_type` VARCHAR(16) NOT NULL,
    `resource` VARCHAR(16) NOT NULL,
    `status` VARCHAR(16) NOT NULL,
    `total_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `success_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `failed_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `error_summary` VARCHAR(255) NULL,
    `errors` JSON NULL,
    `started_at` DATETIME(3) NOT NULL,
    `finished_at` DATETIME(3) NULL,
    `operator_id` BIGINT UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `kingdee_sync_run_created_at_idx`(`created_at`),
    INDEX `kingdee_sync_run_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `production_schedule` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `schedule_no` VARCHAR(32) NOT NULL,
    `product_id` BIGINT UNSIGNED NOT NULL,
    `material_code` VARCHAR(64) NOT NULL,
    `product_name` VARCHAR(128) NOT NULL,
    `spec` VARCHAR(128) NULL,
    `workshop_code` VARCHAR(32) NOT NULL,
    `qty` INTEGER UNSIGNED NOT NULL,
    `due_date` DATE NOT NULL,
    `kingdee_order_no` VARCHAR(32) NULL,
    `no_order_reason` VARCHAR(255) NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'draft',
    `remark` VARCHAR(255) NULL,
    `priority` INTEGER NOT NULL DEFAULT 0,
    `source` VARCHAR(16) NOT NULL DEFAULT 'manual',
    `created_by` BIGINT UNSIGNED NULL,
    `issued_by` BIGINT UNSIGNED NULL,
    `issued_at` DATETIME(3) NULL,
    `received_by` BIGINT UNSIGNED NULL,
    `received_at` DATETIME(3) NULL,
    `withdrawn_by` BIGINT UNSIGNED NULL,
    `withdrawn_at` DATETIME(3) NULL,
    `withdraw_reason` VARCHAR(255) NULL,
    `completed_by` BIGINT UNSIGNED NULL,
    `completed_role` VARCHAR(32) NULL,
    `complete_type` VARCHAR(16) NULL,
    `force_reason` VARCHAR(255) NULL,
    `completed_at` DATETIME(3) NULL,
    `version` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `production_schedule_schedule_no_key`(`schedule_no`),
    INDEX `production_schedule_workshop_code_status_idx`(`workshop_code`, `status`),
    INDEX `production_schedule_kingdee_order_no_idx`(`kingdee_order_no`),
    INDEX `production_schedule_due_date_idx`(`due_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `schedule_log` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `schedule_id` BIGINT UNSIGNED NOT NULL,
    `action` VARCHAR(32) NOT NULL,
    `from_status` VARCHAR(32) NULL,
    `to_status` VARCHAR(32) NULL,
    `operator_id` BIGINT UNSIGNED NULL,
    `operator_role` VARCHAR(32) NULL,
    `reason` VARCHAR(255) NULL,
    `detail` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `schedule_log_schedule_id_created_at_idx`(`schedule_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `production_task` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `task_no` VARCHAR(32) NOT NULL,
    `schedule_id` BIGINT UNSIGNED NOT NULL,
    `workshop_code` VARCHAR(32) NOT NULL,
    `product_id` BIGINT UNSIGNED NOT NULL,
    `material_code` VARCHAR(64) NOT NULL,
    `product_name` VARCHAR(128) NOT NULL,
    `process_id` BIGINT UNSIGNED NOT NULL,
    `process_code` VARCHAR(32) NOT NULL,
    `process_name` VARCHAR(64) NOT NULL,
    `small_proc` VARCHAR(128) NULL,
    `small_proc_norm` VARCHAR(128) NULL,
    `assignee_id` BIGINT UNSIGNED NOT NULL,
    `assignee_name` VARCHAR(64) NOT NULL,
    `machine_line_id` BIGINT UNSIGNED NULL,
    `machine_code` VARCHAR(32) NULL,
    `machine_name` VARCHAR(64) NULL,
    `planned_qty` INTEGER UNSIGNED NOT NULL,
    `reported_qty` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `defect_qty` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `rework_qty` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `scrap_qty` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `status` VARCHAR(32) NOT NULL DEFAULT 'pending_receive',
    `is_insert` BOOLEAN NOT NULL DEFAULT false,
    `assigned_by` BIGINT UNSIGNED NULL,
    `assigned_at` DATETIME(3) NULL,
    `started_at` DATETIME(3) NULL,
    `ended_at` DATETIME(3) NULL,
    `completed_at` DATETIME(3) NULL,
    `total_report_qty` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `owe_qty` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `owe_reason` VARCHAR(255) NULL,
    `is_over_produced` BOOLEAN NOT NULL DEFAULT false,
    `photo_file_id` BIGINT UNSIGNED NULL,
    `photo_count` INTEGER UNSIGNED NULL,
    `returned_reason` VARCHAR(255) NULL,
    `returned_by` BIGINT UNSIGNED NULL,
    `returned_role` VARCHAR(32) NULL,
    `returned_at` DATETIME(3) NULL,
    `remark` VARCHAR(255) NULL,
    `version` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `production_task_task_no_key`(`task_no`),
    INDEX `production_task_schedule_id_status_idx`(`schedule_id`, `status`),
    INDEX `production_task_assignee_id_status_idx`(`assignee_id`, `status`),
    INDEX `production_task_schedule_id_process_id_status_idx`(`schedule_id`, `process_id`, `status`),
    INDEX `production_task_schedule_id_process_id_small_proc_norm_idx`(`schedule_id`, `process_id`, `small_proc_norm`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `task_log` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `task_id` BIGINT UNSIGNED NOT NULL,
    `action` VARCHAR(32) NOT NULL,
    `operator_id` BIGINT UNSIGNED NULL,
    `operator_role` VARCHAR(32) NULL,
    `from_status` VARCHAR(32) NULL,
    `to_status` VARCHAR(32) NULL,
    `qty` INTEGER UNSIGNED NULL,
    `reason` VARCHAR(255) NULL,
    `detail` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `task_log_task_id_created_at_idx`(`task_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `attendance_shift` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT UNSIGNED NOT NULL,
    `biz_date` DATE NOT NULL,
    `workshop_code` VARCHAR(32) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'working',
    `clock_in_at` DATETIME(3) NULL,
    `clock_out_at` DATETIME(3) NULL,
    `work_seconds` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `rest_seconds` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `attendance_shift_biz_date_workshop_code_idx`(`biz_date`, `workshop_code`),
    UNIQUE INDEX `attendance_shift_user_id_biz_date_key`(`user_id`, `biz_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `attendance_segment` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `shift_id` BIGINT UNSIGNED NOT NULL,
    `type` VARCHAR(8) NOT NULL,
    `start_at` DATETIME(3) NOT NULL,
    `end_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `attendance_segment_shift_id_start_at_idx`(`shift_id`, `start_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `work_report` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `report_no` VARCHAR(32) NOT NULL,
    `task_id` BIGINT UNSIGNED NOT NULL,
    `schedule_id` BIGINT UNSIGNED NOT NULL,
    `workshop_code` VARCHAR(32) NOT NULL,
    `owner_user_id` BIGINT UNSIGNED NOT NULL,
    `owner_role` VARCHAR(32) NOT NULL,
    `report_date` DATE NOT NULL,
    `total_qty` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `defect_qty` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `returned_hold_qty` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `qualified_qty` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `hourly_total_qty` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `work_hours` DECIMAL(8, 2) NOT NULL DEFAULT 0,
    `status` VARCHAR(32) NOT NULL DEFAULT 'draft',
    `source` VARCHAR(16) NOT NULL DEFAULT 'normal',
    `photo_file_id` BIGINT UNSIGNED NULL,
    `photo_count` INTEGER UNSIGNED NULL,
    `leader_confirm_by` BIGINT UNSIGNED NULL,
    `leader_confirm_at` DATETIME(3) NULL,
    `reviewed_by` BIGINT UNSIGNED NULL,
    `reviewed_at` DATETIME(3) NULL,
    `returned_reason` VARCHAR(255) NULL,
    `returned_by` BIGINT UNSIGNED NULL,
    `returned_role` VARCHAR(32) NULL,
    `returned_at` DATETIME(3) NULL,
    `submitted_at` DATETIME(3) NULL,
    `version` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `work_report_report_no_key`(`report_no`),
    INDEX `work_report_task_id_status_idx`(`task_id`, `status`),
    INDEX `work_report_report_date_workshop_code_status_idx`(`report_date`, `workshop_code`, `status`),
    INDEX `work_report_owner_user_id_report_date_idx`(`owner_user_id`, `report_date`),
    INDEX `work_report_status_submitted_at_idx`(`status`, `submitted_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `work_report_hourly` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `report_id` BIGINT UNSIGNED NOT NULL,
    `task_id` BIGINT UNSIGNED NOT NULL,
    `report_date` DATE NOT NULL,
    `hour_slot` TINYINT NOT NULL,
    `qty` INTEGER UNSIGNED NOT NULL,
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `work_report_hourly_task_id_report_date_idx`(`task_id`, `report_date`),
    UNIQUE INDEX `work_report_hourly_report_id_report_date_hour_slot_key`(`report_id`, `report_date`, `hour_slot`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `work_report_defect_line` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `report_id` BIGINT UNSIGNED NOT NULL,
    `hourly_id` BIGINT UNSIGNED NULL,
    `task_id` BIGINT UNSIGNED NOT NULL,
    `report_date` DATE NOT NULL,
    `hour_slot` TINYINT NOT NULL,
    `defect_code_id` BIGINT UNSIGNED NOT NULL,
    `defect_code_name` VARCHAR(64) NOT NULL,
    `qty` INTEGER UNSIGNED NOT NULL,
    `remark` VARCHAR(255) NULL,
    `defect_report_id` BIGINT UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `work_report_defect_line_report_id_hour_slot_idx`(`report_id`, `hour_slot`),
    INDEX `work_report_defect_line_task_id_report_date_idx`(`task_id`, `report_date`),
    INDEX `work_report_defect_line_defect_report_id_idx`(`defect_report_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `work_report_edit_log` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `report_id` BIGINT UNSIGNED NOT NULL,
    `task_id` BIGINT UNSIGNED NOT NULL,
    `source` VARCHAR(32) NOT NULL,
    `old_total_qty` INTEGER UNSIGNED NULL,
    `new_total_qty` INTEGER UNSIGNED NULL,
    `reason` VARCHAR(255) NULL,
    `operator_id` BIGINT UNSIGNED NULL,
    `operator_role` VARCHAR(32) NULL,
    `operator_name` VARCHAR(64) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `work_report_edit_log_report_id_created_at_idx`(`report_id`, `created_at`),
    INDEX `work_report_edit_log_task_id_created_at_idx`(`task_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `work_report_return_log` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `report_id` BIGINT UNSIGNED NOT NULL,
    `task_id` BIGINT UNSIGNED NOT NULL,
    `role` VARCHAR(16) NOT NULL,
    `operator_id` BIGINT UNSIGNED NULL,
    `operator_name` VARCHAR(64) NULL,
    `reason` VARCHAR(255) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `work_report_return_log_report_id_created_at_idx`(`report_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `defect_report` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `defect_no` VARCHAR(32) NOT NULL,
    `task_id` BIGINT UNSIGNED NOT NULL,
    `schedule_id` BIGINT UNSIGNED NOT NULL,
    `workshop_code` VARCHAR(32) NOT NULL,
    `report_id` BIGINT UNSIGNED NULL,
    `owner_user_id` BIGINT UNSIGNED NOT NULL,
    `defect_code_id` BIGINT UNSIGNED NOT NULL,
    `defect_code_name` VARCHAR(64) NOT NULL,
    `qty` INTEGER UNSIGNED NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'pending_receive',
    `received_qty` INTEGER UNSIGNED NULL,
    `receive_diff_reason` VARCHAR(255) NULL,
    `received_by` BIGINT UNSIGNED NULL,
    `received_at` DATETIME(3) NULL,
    `judge_result` VARCHAR(16) NULL,
    `disposition` VARCHAR(64) NULL,
    `judge_note` VARCHAR(255) NULL,
    `judged_by` BIGINT UNSIGNED NULL,
    `judged_at` DATETIME(3) NULL,
    `return_reason` VARCHAR(255) NULL,
    `returned_by` BIGINT UNSIGNED NULL,
    `returned_at` DATETIME(3) NULL,
    `source` VARCHAR(16) NOT NULL DEFAULT 'hourly',
    `version` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `defect_report_defect_no_key`(`defect_no`),
    INDEX `defect_report_task_id_status_idx`(`task_id`, `status`),
    INDEX `defect_report_workshop_code_status_idx`(`workshop_code`, `status`),
    INDEX `defect_report_status_created_at_idx`(`status`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `first_article_inspection` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `inspection_no` VARCHAR(32) NOT NULL,
    `task_id` BIGINT UNSIGNED NOT NULL,
    `schedule_id` BIGINT UNSIGNED NOT NULL,
    `workshop_code` VARCHAR(32) NOT NULL,
    `batch_no` VARCHAR(64) NOT NULL,
    `inspection_type` VARCHAR(16) NOT NULL,
    `sample_qty` INTEGER UNSIGNED NOT NULL,
    `result` VARCHAR(16) NOT NULL,
    `defect_desc` VARCHAR(255) NULL,
    `action` VARCHAR(32) NULL,
    `status` VARCHAR(16) NOT NULL,
    `recheck_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `inspected_by` BIGINT UNSIGNED NOT NULL,
    `inspected_at` DATETIME(3) NOT NULL,
    `checked_by` BIGINT UNSIGNED NULL,
    `checked_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `first_article_inspection_inspection_no_key`(`inspection_no`),
    INDEX `first_article_inspection_task_id_inspection_type_idx`(`task_id`, `inspection_type`),
    INDEX `first_article_inspection_workshop_code_inspected_at_idx`(`workshop_code`, `inspected_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `material_logistics` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `log_no` VARCHAR(32) NOT NULL,
    `task_id` BIGINT UNSIGNED NULL,
    `schedule_id` BIGINT UNSIGNED NULL,
    `workshop_code` VARCHAR(32) NOT NULL,
    `product_id` BIGINT UNSIGNED NULL,
    `product_name` VARCHAR(128) NULL,
    `direction` VARCHAR(32) NOT NULL,
    `log_type_name` VARCHAR(64) NOT NULL,
    `from_warehouse_code` VARCHAR(32) NULL,
    `from_warehouse_name` VARCHAR(64) NULL,
    `to_warehouse_code` VARCHAR(32) NULL,
    `to_warehouse_name` VARCHAR(64) NULL,
    `qty` INTEGER UNSIGNED NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'pending_confirm',
    `submitter_id` BIGINT UNSIGNED NOT NULL,
    `submitted_at` DATETIME(3) NOT NULL,
    `confirmed_by` BIGINT UNSIGNED NULL,
    `confirmed_at` DATETIME(3) NULL,
    `rejected_by` BIGINT UNSIGNED NULL,
    `rejected_at` DATETIME(3) NULL,
    `reject_reason` VARCHAR(255) NULL,
    `withdrawn_by` BIGINT UNSIGNED NULL,
    `withdrawn_at` DATETIME(3) NULL,
    `voided_by` BIGINT UNSIGNED NULL,
    `voided_at` DATETIME(3) NULL,
    `void_reason` VARCHAR(255) NULL,
    `resubmit_from_id` BIGINT UNSIGNED NULL,
    `wms_batch_id` BIGINT UNSIGNED NULL,
    `wms_status` VARCHAR(16) NOT NULL DEFAULT 'pending_generate',
    `version` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `material_logistics_log_no_key`(`log_no`),
    INDEX `material_logistics_task_id_status_idx`(`task_id`, `status`),
    INDEX `material_logistics_schedule_id_idx`(`schedule_id`),
    INDEX `material_logistics_status_submitted_at_idx`(`status`, `submitted_at`),
    INDEX `material_logistics_wms_batch_id_wms_status_idx`(`wms_batch_id`, `wms_status`),
    INDEX `material_logistics_from_warehouse_code_idx`(`from_warehouse_code`),
    INDEX `material_logistics_to_warehouse_code_idx`(`to_warehouse_code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `wms_entry_batch` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `batch_no` VARCHAR(32) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'pending_entry',
    `is_current` BOOLEAN NOT NULL DEFAULT true,
    `total_rows` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `entered_rows` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `diff_rows` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `generated_by` BIGINT UNSIGNED NULL,
    `generated_at` DATETIME(3) NULL,
    `export_state` VARCHAR(16) NOT NULL DEFAULT 'not_exported',
    `exported_at` DATETIME(3) NULL,
    `note` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `wms_entry_batch_batch_no_key`(`batch_no`),
    INDEX `wms_entry_batch_is_current_idx`(`is_current`),
    INDEX `wms_entry_batch_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `wms_entry_line` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `batch_id` BIGINT UNSIGNED NOT NULL,
    `logistics_id` BIGINT UNSIGNED NOT NULL,
    `log_no` VARCHAR(32) NOT NULL,
    `biz_date` DATE NOT NULL,
    `workshop_code` VARCHAR(32) NOT NULL,
    `direction` VARCHAR(32) NOT NULL,
    `from_warehouse_name` VARCHAR(64) NULL,
    `to_warehouse_name` VARCHAR(64) NULL,
    `product_code` VARCHAR(64) NOT NULL,
    `product_name` VARCHAR(128) NOT NULL,
    `qty` INTEGER UNSIGNED NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'pending_entry',
    `difference_note` VARCHAR(255) NULL,
    `entered_by` BIGINT UNSIGNED NULL,
    `entered_at` DATETIME(3) NULL,
    `voided_by` BIGINT UNSIGNED NULL,
    `voided_at` DATETIME(3) NULL,
    `void_reason` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `wms_entry_line_batch_id_status_idx`(`batch_id`, `status`),
    INDEX `wms_entry_line_logistics_id_idx`(`logistics_id`),
    UNIQUE INDEX `wms_entry_line_batch_id_logistics_id_key`(`batch_id`, `logistics_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `wms_export_record` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `batch_id` BIGINT UNSIGNED NOT NULL,
    `export_type` VARCHAR(16) NOT NULL,
    `file_name` VARCHAR(255) NOT NULL,
    `sheet_count` INTEGER UNSIGNED NOT NULL,
    `row_count` INTEGER UNSIGNED NOT NULL,
    `filter_json` JSON NULL,
    `exported_by` BIGINT UNSIGNED NULL,
    `exported_at` DATETIME(3) NOT NULL,
    `is_current` BOOLEAN NOT NULL DEFAULT true,

    INDEX `wms_export_record_batch_id_exported_at_idx`(`batch_id`, `exported_at`),
    INDEX `wms_export_record_export_type_exported_at_idx`(`export_type`, `exported_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `return_order` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `return_no` VARCHAR(32) NOT NULL,
    `original_task_id` BIGINT UNSIGNED NOT NULL,
    `original_schedule_id` BIGINT UNSIGNED NULL,
    `workshop_code` VARCHAR(32) NOT NULL,
    `product_id` BIGINT UNSIGNED NULL,
    `product_name` VARCHAR(128) NOT NULL,
    `qty` INTEGER UNSIGNED NOT NULL,
    `reason` VARCHAR(255) NOT NULL,
    `defect_code_id` BIGINT UNSIGNED NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'pending_confirm',
    `original_logistics_id` BIGINT UNSIGNED NULL,
    `wms_offline_required` BOOLEAN NOT NULL DEFAULT false,
    `wms_offline_result` VARCHAR(255) NULL,
    `wms_offline_note` VARCHAR(255) NULL,
    `confirmed_by` BIGINT UNSIGNED NULL,
    `confirmed_at` DATETIME(3) NULL,
    `created_by` BIGINT UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `return_order_return_no_key`(`return_no`),
    INDEX `return_order_original_task_id_idx`(`original_task_id`),
    INDEX `return_order_workshop_code_status_idx`(`workshop_code`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `rework_task` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `rework_no` VARCHAR(32) NOT NULL,
    `return_order_id` BIGINT UNSIGNED NOT NULL,
    `workshop_code` VARCHAR(32) NOT NULL,
    `product_id` BIGINT UNSIGNED NULL,
    `product_name` VARCHAR(128) NOT NULL,
    `qty` INTEGER UNSIGNED NOT NULL,
    `assignee_id` BIGINT UNSIGNED NULL,
    `assignee_name` VARCHAR(64) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'pending_receive',
    `created_by` BIGINT UNSIGNED NULL,
    `assigned_at` DATETIME(3) NULL,
    `started_at` DATETIME(3) NULL,
    `completed_at` DATETIME(3) NULL,
    `remark` VARCHAR(255) NULL,
    `version` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `rework_task_rework_no_key`(`rework_no`),
    INDEX `rework_task_return_order_id_idx`(`return_order_id`),
    INDEX `rework_task_assignee_id_status_idx`(`assignee_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `exception_record` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `exception_no` VARCHAR(32) NOT NULL,
    `schedule_id` BIGINT UNSIGNED NULL,
    `task_id` BIGINT UNSIGNED NULL,
    `workshop_code` VARCHAR(32) NOT NULL,
    `type` VARCHAR(32) NOT NULL,
    `exception_code_id` BIGINT UNSIGNED NULL,
    `exception_code_name` VARCHAR(64) NULL,
    `occurred_at` DATETIME(3) NOT NULL,
    `duration_minutes` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `responsible_process` VARCHAR(64) NULL,
    `affected_qty` INTEGER UNSIGNED NULL,
    `remark` VARCHAR(255) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'open',
    `marked_by` BIGINT UNSIGNED NULL,
    `marked_at` DATETIME(3) NULL,
    `closed_by` BIGINT UNSIGNED NULL,
    `closed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `exception_record_exception_no_key`(`exception_no`),
    INDEX `exception_record_workshop_code_status_occurred_at_idx`(`workshop_code`, `status`, `occurred_at`),
    INDEX `exception_record_schedule_id_idx`(`schedule_id`),
    INDEX `exception_record_task_id_idx`(`task_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `operation_log` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `request_id` VARCHAR(64) NULL,
    `user_id` BIGINT UNSIGNED NULL,
    `user_name` VARCHAR(64) NULL,
    `role_code` VARCHAR(32) NULL,
    `workshop_code` VARCHAR(32) NULL,
    `module` VARCHAR(32) NOT NULL,
    `action` VARCHAR(32) NOT NULL,
    `entity_type` VARCHAR(32) NULL,
    `entity_id` BIGINT UNSIGNED NULL,
    `entity_no` VARCHAR(32) NULL,
    `summary` VARCHAR(255) NULL,
    `detail` JSON NULL,
    `ip` VARCHAR(64) NULL,
    `user_agent` VARCHAR(255) NULL,
    `result` VARCHAR(16) NOT NULL DEFAULT 'success',
    `error_message` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `operation_log_entity_type_entity_id_idx`(`entity_type`, `entity_id`),
    INDEX `operation_log_user_id_created_at_idx`(`user_id`, `created_at`),
    INDEX `operation_log_module_action_created_at_idx`(`module`, `action`, `created_at`),
    INDEX `operation_log_request_id_idx`(`request_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `master_change_log` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `entity_type` VARCHAR(32) NOT NULL,
    `entity_id` BIGINT UNSIGNED NULL,
    `entity_no` VARCHAR(32) NOT NULL,
    `entity_name` VARCHAR(128) NULL,
    `workshop_code` VARCHAR(32) NULL,
    `action` VARCHAR(16) NOT NULL,
    `changes` JSON NULL,
    `summary` VARCHAR(255) NULL,
    `operator_id` BIGINT UNSIGNED NULL,
    `operator_name` VARCHAR(64) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `master_change_log_entity_type_created_at_idx`(`entity_type`, `created_at`),
    INDEX `master_change_log_entity_no_idx`(`entity_no`),
    INDEX `master_change_log_operator_id_created_at_idx`(`operator_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `idempotency_record` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT UNSIGNED NOT NULL,
    `route_key` VARCHAR(128) NOT NULL,
    `idempotency_key` VARCHAR(64) NOT NULL,
    `request_hash` VARCHAR(64) NOT NULL,
    `response_status` INTEGER NULL,
    `response_body` JSON NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idempotency_record_expires_at_idx`(`expires_at`),
    UNIQUE INDEX `idempotency_record_user_id_route_key_idempotency_key_key`(`user_id`, `route_key`, `idempotency_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `export_log` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `export_type` VARCHAR(32) NOT NULL,
    `file_name` VARCHAR(255) NOT NULL,
    `sheet_count` INTEGER UNSIGNED NOT NULL,
    `row_count` INTEGER UNSIGNED NOT NULL,
    `filter_json` JSON NULL,
    `operator_id` BIGINT UNSIGNED NULL,
    `operator_name` VARCHAR(64) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `export_log_export_type_created_at_idx`(`export_type`, `created_at`),
    INDEX `export_log_operator_id_idx`(`operator_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;


-- ============================================================================
-- CHECK 约束（v0.5 枚举口径：VARCHAR + CHECK，不使用 MySQL ENUM）
-- ============================================================================
ALTER TABLE `sys_user` ADD CONSTRAINT `chk_sys_user_role` CHECK (`role_code` IN ('worker','leader','quality','warehouse','statistician','manager','admin'));

ALTER TABLE `production_schedule` ADD CONSTRAINT `chk_schedule_status` CHECK (`status` IN ('draft','pending_receive','received','in_progress','completed','withdrawn'));
ALTER TABLE `production_schedule` ADD CONSTRAINT `chk_schedule_source` CHECK (`source` IN ('manual','kingdee'));
ALTER TABLE `production_schedule` ADD CONSTRAINT `chk_schedule_complete_type` CHECK (`complete_type` IS NULL OR `complete_type` IN ('manual','force'));

ALTER TABLE `production_task` ADD CONSTRAINT `chk_task_status` CHECK (`status` IN ('pending_receive','in_progress','pending_report','returned_todo','completed','cancelled'));

ALTER TABLE `attendance_shift` ADD CONSTRAINT `chk_shift_status` CHECK (`status` IN ('working','resting','off_duty'));
ALTER TABLE `attendance_segment` ADD CONSTRAINT `chk_segment_type` CHECK (`type` IN ('work','rest'));

ALTER TABLE `work_report` ADD CONSTRAINT `chk_report_status` CHECK (`status` IN ('draft','pending_leader_confirm','pending_stats_review','reviewed','returned'));
ALTER TABLE `work_report` ADD CONSTRAINT `chk_report_source` CHECK (`source` IN ('normal','resubmit'));
ALTER TABLE `work_report_hourly` ADD CONSTRAINT `chk_hourly_slot` CHECK (`hour_slot` BETWEEN 0 AND 23);
ALTER TABLE `work_report_return_log` ADD CONSTRAINT `chk_return_log_role` CHECK (`role` IN ('leader','stat'));

ALTER TABLE `defect_report` ADD CONSTRAINT `chk_defect_status` CHECK (`status` IN ('draft','pending_receive','pending_judge','returned','judged'));
ALTER TABLE `defect_report` ADD CONSTRAINT `chk_defect_judge` CHECK (`judge_result` IS NULL OR `judge_result` IN ('rework','scrap'));
ALTER TABLE `defect_report` ADD CONSTRAINT `chk_defect_source` CHECK (`source` IN ('hourly','manual'));

ALTER TABLE `first_article_inspection` ADD CONSTRAINT `chk_fai_type` CHECK (`inspection_type` IN ('first','recheck'));
ALTER TABLE `first_article_inspection` ADD CONSTRAINT `chk_fai_result` CHECK (`result` IN ('qualified','unqualified'));
ALTER TABLE `first_article_inspection` ADD CONSTRAINT `chk_fai_status` CHECK (`status` IN ('pending_recheck','passed'));

ALTER TABLE `material_logistics` ADD CONSTRAINT `chk_logistics_status` CHECK (`status` IN ('draft','pending_confirm','confirmed','rejected','withdrawn','voided'));
ALTER TABLE `material_logistics` ADD CONSTRAINT `chk_logistics_direction` CHECK (`direction` IN ('picking','finish_inbound','finish_inbound_bb','return_material','transfer'));
ALTER TABLE `material_logistics` ADD CONSTRAINT `chk_logistics_wms_status` CHECK (`wms_status` IN ('pending_generate','pending_entry','entered','difference'));

ALTER TABLE `wms_entry_batch` ADD CONSTRAINT `chk_wms_batch_status` CHECK (`status` IN ('pending_entry','entered','difference'));
ALTER TABLE `wms_entry_batch` ADD CONSTRAINT `chk_wms_batch_export` CHECK (`export_state` IN ('not_exported','current','expired','dirty'));
ALTER TABLE `wms_entry_line` ADD CONSTRAINT `chk_wms_line_status` CHECK (`status` IN ('pending_entry','entered','difference','voided'));
ALTER TABLE `wms_export_record` ADD CONSTRAINT `chk_wms_export_type` CHECK (`export_type` IN ('daily','history'));

ALTER TABLE `return_order` ADD CONSTRAINT `chk_return_status` CHECK (`status` IN ('pending_confirm','confirmed','cancelled'));
ALTER TABLE `rework_task` ADD CONSTRAINT `chk_rework_status` CHECK (`status` IN ('pending_receive','in_progress','completed','cancelled'));
ALTER TABLE `exception_record` ADD CONSTRAINT `chk_exception_status` CHECK (`status` IN ('open','closed'));

ALTER TABLE `operation_log` ADD CONSTRAINT `chk_oplog_result` CHECK (`result` IN ('success','fail'));
ALTER TABLE `master_change_log` ADD CONSTRAINT `chk_mcl_entity` CHECK (`entity_type` IN ('product','process','machine','warehouse','defect_code','exception_code'));
ALTER TABLE `master_change_log` ADD CONSTRAINT `chk_mcl_action` CHECK (`action` IN ('create','update','enable','disable','import'));
