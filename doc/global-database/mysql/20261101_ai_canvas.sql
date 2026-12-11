-- 同一项目下多画布
CREATE TABLE IF NOT EXISTS `ai_canvas` (
  `id` BIGINT NOT NULL PRIMARY KEY,
  `project_id` BIGINT NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `graph_json` LONGTEXT NULL,
  `sort_no` INT NOT NULL DEFAULT 0,
  `create_by` BIGINT NULL,
  `create_time` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `update_by` BIGINT NULL,
  `update_time` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `deleted` TINYINT NOT NULL DEFAULT 0,
  KEY `idx_canvas_project` (`project_id`, `deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='项目画布';

-- 把已有工作流迁移成默认画布
INSERT INTO `ai_canvas` (`id`, `project_id`, `name`, `graph_json`, `sort_no`)
SELECT `id`, `project_id`, CONCAT('画布 1'), `graph_json`, 0 FROM `ai_workflow` w
WHERE NOT EXISTS (SELECT 1 FROM `ai_canvas` c WHERE c.`project_id` = w.`project_id` AND c.`deleted` = 0);
