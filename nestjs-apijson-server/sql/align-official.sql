-- ============================================================
-- APIJSON NestJS 对齐官方 元数据表 DDL
-- 对齐官方 MySQL/single/sys_Access.sql / sys_Request.sql 结构，
-- 并按设计文档 §8.4/§16.3 扩展 fake_delete 假删配置列。
-- 用法：在业务库执行本文件后，由 MetadataService 自动加载（60s 轮询刷新）。
-- ============================================================

-- ------------------------------------------------------------
-- access：权限矩阵（6 角色 × 7 方法）+ 假删配置
-- 角色值：UNKNOWN / LOGIN / CONTACT / CIRCLE / OWNER / ADMIN
-- 未配置的表：读默认放开（告警）、写一律 403（见 AccessVerifierService）
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `access` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `debug` tinyint(1) NOT NULL DEFAULT 0 COMMENT '是否调试',
  `name` varchar(50) NOT NULL COMMENT '表名，必须与数据库表名一致',
  `alias` varchar(50) DEFAULT NULL COMMENT '外部调用的表别名',
  `get` varchar(500) NOT NULL DEFAULT '["UNKNOWN", "LOGIN", "CONTACT", "CIRCLE", "OWNER", "ADMIN"]' COMMENT '允许 get 的角色',
  `head` varchar(500) NOT NULL DEFAULT '["UNKNOWN", "LOGIN", "CONTACT", "CIRCLE", "OWNER", "ADMIN"]' COMMENT '允许 head 的角色',
  `gets` varchar(500) NOT NULL DEFAULT '["LOGIN", "CONTACT", "CIRCLE", "OWNER", "ADMIN"]' COMMENT '允许 gets 的角色',
  `heads` varchar(500) NOT NULL DEFAULT '["LOGIN", "CONTACT", "CIRCLE", "OWNER", "ADMIN"]' COMMENT '允许 heads 的角色',
  `post` varchar(500) NOT NULL DEFAULT '["OWNER", "ADMIN"]' COMMENT '允许 post 的角色',
  `put` varchar(500) NOT NULL DEFAULT '["OWNER", "ADMIN"]' COMMENT '允许 put 的角色',
  `delete` varchar(500) NOT NULL DEFAULT '["OWNER", "ADMIN"]' COMMENT '允许 delete 的角色',
  `fake_delete` varchar(500) DEFAULT NULL COMMENT '假删配置 JSON {"deletedKey":"deleted","deletedValue":1}，DELETE 自动转 UPDATE',
  `date` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_access_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='APIJSON 权限配置表（对齐官方 sys_Access）';

-- 系统表默认配置：仅 ADMIN 可写（与代码内置 SYSTEM_ACCESS_MAP 一致，此处显式落库）
INSERT INTO `access` (`name`, `alias`, `get`, `head`, `gets`, `heads`, `post`, `put`, `delete`) VALUES
  ('access',   'Access',   '["ADMIN"]', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]'),
  ('request',  'Request',  '["ADMIN"]', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]'),
  ('function', 'Function', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]'),
  ('document', 'Document', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]', '["ADMIN"]');

-- 示例：业务表配置（按需复制修改表名）
-- INSERT INTO `access` (`name`, `alias`, `post`, `put`, `delete`, `fake_delete`) VALUES
--   ('moment', 'Moment', '["LOGIN", "OWNER", "ADMIN"]', '["OWNER", "ADMIN"]', '["OWNER", "ADMIN"]',
--    '{"deletedKey":"deleted","deletedValue":1}');

-- ------------------------------------------------------------
-- request：写操作预校验（Structure：NECESSARY/DISALLOW/UNIQUE）
-- structure 按方法分 INSERT/UPDATE/DELETE 三档
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `request` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `debug` tinyint(1) NOT NULL DEFAULT 0 COMMENT '是否调试',
  `version` tinyint NOT NULL DEFAULT 1 COMMENT '版本号',
  `method` varchar(10) NOT NULL DEFAULT 'POST' COMMENT '操作方法（历史字段）',
  `tag` varchar(20) NOT NULL DEFAULT '注册' COMMENT '标签（历史字段）',
  `structure` json NOT NULL COMMENT '请求结构校验配置',
  `detail` varchar(1000) DEFAULT NULL COMMENT '详细说明',
  `date` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='APIJSON 写操作预校验表（对齐官方 sys_Request）';

-- 说明：本实现按 table 列定位配置，官方表为 tag 维度；为保证兼容，采用如下结构：
CREATE TABLE IF NOT EXISTS `request_table` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `table` varchar(50) NOT NULL COMMENT '表名',
  `structure` json NOT NULL COMMENT '{"INSERT":{"NECESSARY":[],"DISALLOW":[],"UNIQUE":[]},"UPDATE":{...},"DELETE":{...}}',
  `date` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_request_table` (`table`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='APIJSON 按表写校验配置';

-- 示例：
-- INSERT INTO `request_table` (`table`, `structure`) VALUES
--   ('user', '{"INSERT":{"NECESSARY":["name","phone"],"DISALLOW":["id","userId"],"UNIQUE":["phone"]},"UPDATE":{"DISALLOW":["id"]}}');

-- ------------------------------------------------------------
-- function：远程函数注册（Phase 4 预留，当前版本不启用）
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `function` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `debug` tinyint(1) NOT NULL DEFAULT 0,
  `name` varchar(50) NOT NULL COMMENT '函数名',
  `returntype` varchar(50) NOT NULL DEFAULT 'Object' COMMENT '返回类型',
  `arguments` varchar(200) DEFAULT NULL COMMENT '参数列表',
  `permission` varchar(500) NOT NULL DEFAULT '["LOGIN"]' COMMENT '允许角色',
  `request` varchar(500) DEFAULT NULL COMMENT '远程调用配置（method/url/params）',
  `date` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_function_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='APIJSON 远程函数注册表（对齐官方 sys_Function，Phase 4 预留）';
