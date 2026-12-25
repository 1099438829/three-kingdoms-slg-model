
CREATE TABLE IF NOT EXISTS `tb_user_info` (
  `uid` int unsigned NOT NULL AUTO_INCREMENT,
  `username` varchar(20) NOT NULL COMMENT '用户名',
  `passcode` char(12) NOT NULL DEFAULT '' COMMENT '加密随机数',
  `passwd` char(64) NOT NULL DEFAULT '' COMMENT 'md5密码',
  `status` tinyint unsigned NOT NULL DEFAULT 0 COMMENT '用户账号状态。0-默认；1-冻结；2-停号',
  `hardware` varchar(64) NOT NULL DEFAULT '' COMMENT 'hardware',
  `ctime` timestamp NOT NULL DEFAULT '2013-03-15 14:38:09',
  `mtime` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`uid`),
  UNIQUE KEY (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '用户信息表';

CREATE TABLE IF NOT EXISTS `tb_login_history` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `uid` int unsigned NOT NULL DEFAULT 0 COMMENT '用户UID',
  `state` tinyint unsigned NOT NULL DEFAULT '0' COMMENT '登录状态，0登录，1登出',
  `ctime` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '登录时间',
  `ip` varchar(31) NOT NULL DEFAULT '' COMMENT 'ip',
  `hardware` varchar(64) NOT NULL DEFAULT '' COMMENT 'hardware',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '用户登录表';

CREATE TABLE IF NOT EXISTS `tb_login_last` (
   `id` int unsigned NOT NULL AUTO_INCREMENT,
   `uid` int unsigned NOT NULL DEFAULT 0 COMMENT '用户UID',
   `login_time` timestamp COMMENT '登录时间',
   `logout_time` timestamp COMMENT '登出时间',
   `ip` varchar(31) NOT NULL DEFAULT '' COMMENT 'ip',
   `is_logout` tinyint unsigned NOT NULL DEFAULT 0 COMMENT '是否logout,1:logout，0:login',
   `session` varchar(100) COMMENT '会话',
   `hardware` varchar(64) NOT NULL DEFAULT '' COMMENT 'hardware',
   UNIQUE KEY (`uid`),
   PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '最后一次用户登录表';

CREATE TABLE IF NOT EXISTS `tb_role_1` (
   `rid` int unsigned NOT NULL AUTO_INCREMENT COMMENT 'roleId',
   `uid` int unsigned NOT NULL COMMENT '用户UID',
   `headId` int unsigned NOT NULL DEFAULT 0 COMMENT '头像Id',
   `sex` tinyint unsigned NOT NULL DEFAULT '0' COMMENT '性别，0:女 1男',
   `nick_name` varchar(100) COMMENT 'nick_name' ,
   `balance` int unsigned NOT NULL DEFAULT 0 COMMENT '余额',
   `login_time` timestamp COMMENT '登录时间',
   `logout_time` timestamp COMMENT '登出时间',
   `profile` varchar(500) COMMENT '个人简介',
   `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
   UNIQUE KEY (`uid`, `nick_name`),
   PRIMARY KEY (`rid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '玩家表';

CREATE TABLE IF NOT EXISTS `tb_map_role_city_1` (
   `cityId` int unsigned NOT NULL AUTO_INCREMENT COMMENT 'cityId',
   `rid` int unsigned NOT NULL COMMENT 'roleId',
   `x` int unsigned NOT NULL COMMENT 'x坐标',
   `y` int unsigned NOT NULL COMMENT 'y坐标',
   `name` varchar(100) NOT NULL DEFAULT '城池' COMMENT '城池名称',
   `is_main` tinyint unsigned NOT NULL DEFAULT 0 COMMENT '是否是主城',
   `cur_durable` int unsigned NOT NULL COMMENT '当前耐久',
   `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
   `occupy_time` timestamp DEFAULT '2013-03-15 14:38:09' COMMENT '占领时间',
   PRIMARY KEY (`cityId`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '玩家城池';



CREATE TABLE IF NOT EXISTS `tb_map_role_build_1` (
   `id` int unsigned NOT NULL AUTO_INCREMENT,
   `rid` int unsigned NOT NULL,
   `type` int unsigned NOT NULL COMMENT '建筑类型',
   `level` tinyint unsigned NOT NULL COMMENT '建筑等级',
   `op_level` tinyint unsigned COMMENT '建筑操作等级',
   `x` int unsigned NOT NULL COMMENT 'x坐标',
   `y` int unsigned NOT NULL COMMENT 'y坐标',
   `name` varchar(100) NOT NULL COMMENT '名称',
   `max_durable` int unsigned NOT NULL COMMENT '最大耐久',
   `cur_durable` int unsigned NOT NULL COMMENT '当前耐久',
   `end_time` timestamp DEFAULT '2013-03-15 14:38:09' COMMENT '建造、升级、拆除结束时间',
   `occupy_time` timestamp DEFAULT '2013-03-15 14:38:09' COMMENT '占领时间',
   `giveUp_time` int unsigned DEFAULT '0' COMMENT '放弃时间',
   PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '角色建筑';

CREATE TABLE IF NOT EXISTS `tb_city_facility_1` (
   `id` int unsigned NOT NULL AUTO_INCREMENT,
   `cityId` int unsigned NOT NULL COMMENT '城市id',
   `rid` int unsigned NOT NULL,
   `facilities` varchar(4096) NOT NULL COMMENT '设施列表，格式为json结构',
   UNIQUE KEY (`cityId`),
   PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '城池设施';

CREATE TABLE IF NOT EXISTS `tb_role_res_1` (
   `id` int unsigned NOT NULL AUTO_INCREMENT COMMENT 'id',
   `rid` int unsigned NOT NULL COMMENT 'rid',
   `wood` int unsigned NOT NULL COMMENT '木',
   `iron` int unsigned NOT NULL COMMENT '铁',
   `stone` int unsigned NOT NULL COMMENT '石头',
   `grain` int unsigned NOT NULL COMMENT '粮食',
   `gold` int unsigned NOT NULL COMMENT '金币',
   `decree` int unsigned NOT NULL COMMENT '令牌',
   UNIQUE KEY (`rid`),
   PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '角色资源表';

CREATE TABLE IF NOT EXISTS `tb_general_1` (
   `id` int unsigned NOT NULL AUTO_INCREMENT COMMENT 'id',
   `rid` int unsigned NOT NULL COMMENT 'rid',
   `cfgId` int unsigned NOT NULL COMMENT '配置id',
   `physical_power` int unsigned NOT NULL COMMENT '体力',
   `exp` int unsigned NOT NULL COMMENT '经验',
   `order` tinyint NOT NULL COMMENT '第几队',
   `level` tinyint unsigned NOT NULL DEFAULT 1 COMMENT 'level',
   `cityId` int NOT NULL DEFAULT 0 COMMENT '城市id',
   `star`  int NOT NULL DEFAULT 0 COMMENT '稀有度(星级)',
   `star_lv` int NOT NULL DEFAULT 0 COMMENT '稀有度(星级)进阶等级级',
   `arms` int NOT NULL DEFAULT 0 COMMENT '兵种',
   `has_pr_point` int NOT NULL DEFAULT 0 COMMENT '总属性点',
   `use_pr_point` int NOT NULL DEFAULT 0 COMMENT '已用属性点',
   `attack_distance` int NOT NULL DEFAULT 0 COMMENT '攻击距离',
   `force_added` int NOT NULL DEFAULT 0 COMMENT '已加攻击属性',
   `strategy_added` int NOT NULL DEFAULT 0 COMMENT '已加战略属性',
   `defense_added` int NOT NULL DEFAULT 0 COMMENT '已加防御属性',
   `speed_added` int NOT NULL DEFAULT 0 COMMENT '已加速度属性',
   `destroy_added` int NOT NULL DEFAULT 0 COMMENT '已加破坏属性',
   `parentId` int NOT NULL DEFAULT 0 COMMENT '已合成到武将的id',
   `compose_type` int NOT NULL DEFAULT 0 COMMENT '合成类型',
   `skills` varchar(64) NOT NULL DEFAULT '[0, 0, 0]' COMMENT '携带的技能',
   `state` tinyint unsigned NOT NULL DEFAULT '0' COMMENT '0:正常，1:转换掉了',
   `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
   PRIMARY KEY (`id`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '将领表';

CREATE TABLE IF NOT EXISTS `tb_army_1` (
   `id` int unsigned NOT NULL AUTO_INCREMENT COMMENT 'id',
   `rid` int unsigned NOT NULL COMMENT 'rid',
   `cityId` int unsigned NOT NULL COMMENT '城市id',
   `order` tinyint unsigned NOT NULL DEFAULT 0 COMMENT '第几队 1-5队',
   `generals` varchar(256) NOT NULL DEFAULT '[0, 0, 0]' COMMENT '将领',
   `soldiers` varchar(256) NOT NULL DEFAULT '[0, 0, 0]' COMMENT '士兵',
   `conscript_times` varchar(256) NOT NULL DEFAULT '[0, 0, 0]' COMMENT '征兵结束时间',
   `conscript_cnts` varchar(256) NOT NULL DEFAULT '[0, 0, 0]' COMMENT '征兵数量',
   `cmd` tinyint unsigned NOT NULL DEFAULT 0 COMMENT '命令  0:空闲 1:攻击 2：驻军 3:返回',
   `from_x` int unsigned NOT NULL COMMENT '来自x坐标',
   `from_y` int unsigned NOT NULL COMMENT '来自y坐标',
   `to_x` int unsigned COMMENT '去往x坐标',
   `to_y` int unsigned COMMENT '去往y坐标',
   `start` timestamp COMMENT '出发时间',
   `end` timestamp COMMENT '到达时间',
   UNIQUE KEY (`rid`, `cityId`, `order`),
   PRIMARY KEY (`id`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '军队表';

CREATE TABLE IF NOT EXISTS `tb_war_report_1` (
   `id` int unsigned NOT NULL AUTO_INCREMENT COMMENT 'id',
   `a_rid` int unsigned NOT NULL COMMENT '攻击方id',
   `d_rid` int unsigned NOT NULL DEFAULT 0 COMMENT '防守方id,0为系统npc',
   `b_a_army` varchar(512) NOT NULL COMMENT '开始攻击方军队',
   `b_d_army` varchar(512) NOT NULL COMMENT '开始防守方军队',
   `e_a_army` varchar(512) NOT NULL COMMENT '开始攻击方军队',
   `e_d_army` varchar(512) NOT NULL COMMENT '开始防守方军队',
   `b_a_general` varchar(512) NOT NULL COMMENT '开始攻击方武将',
   `b_d_general` varchar(512) NOT NULL COMMENT '开始防守方武将',
   `e_a_general` varchar(512) NOT NULL COMMENT '结束攻击方武将',
   `e_d_general` varchar(512) NOT NULL COMMENT '结束防守方武将',
   `rounds` varchar(10240) NOT NULL COMMENT '回合战报数据',
   `result` tinyint unsigned NOT NULL DEFAULT 0 COMMENT '0失败，1打平，2胜利',
   `a_is_read` tinyint unsigned NOT NULL DEFAULT 0 COMMENT '攻击方战报是否已阅 0:未阅 1:已阅',
   `d_is_read` tinyint unsigned NOT NULL DEFAULT 0 COMMENT '攻击方战报是否已阅 0:未阅 1:已阅',
   `destroy` int unsigned COMMENT '破坏了多少耐久',
   `occupy` tinyint unsigned NOT NULL DEFAULT 0 COMMENT '是否攻占 0:否 1:是',
   `x` int unsigned COMMENT 'x坐标',
   `y` int unsigned COMMENT 'y坐标',
   `ctime` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
   PRIMARY KEY (`id`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '战报表';

CREATE TABLE IF NOT EXISTS `tb_coalition_1` (
   `id` int unsigned NOT NULL AUTO_INCREMENT COMMENT 'id',
   `name` varchar(20) NOT NULL COMMENT '联盟名字',
   `members` varchar(2048) NOT NULL COMMENT '成员',
   `create_id` int unsigned NOT NULL COMMENT '创建者id',
   `chairman` int unsigned NOT NULL COMMENT '盟主',
   `vice_chairman` int unsigned NOT NULL COMMENT '副盟主',
   `notice` varchar(256) COMMENT '公告',
   `state` tinyint unsigned NOT NULL DEFAULT '1' COMMENT '0解散，1运行中',
   `ctime` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
   PRIMARY KEY (`id`),
   UNIQUE KEY (`name`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '联盟';

CREATE TABLE IF NOT EXISTS `tb_coalition_apply_1` (
   `id` int unsigned NOT NULL AUTO_INCREMENT COMMENT 'id',
   `union_id` int unsigned NOT NULL COMMENT '联盟id',
   `rid` int unsigned NOT NULL COMMENT '申请者的rid',
   `state` tinyint unsigned NOT NULL DEFAULT '0' COMMENT '申请状态，0未处理，1拒绝，2通过',
   `ctime` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '联盟申请表';

CREATE TABLE IF NOT EXISTS `tb_role_attribute_1` (
   `id` int unsigned NOT NULL AUTO_INCREMENT COMMENT 'id',
   `rid` int unsigned NOT NULL COMMENT 'rid',
   `parent_id` tinyint unsigned NOT NULL DEFAULT '0' COMMENT '上级联盟id',
   `collect_times` tinyint unsigned NOT NULL DEFAULT '0' COMMENT '征收次数',
   `last_collect_time` timestamp DEFAULT '2013-03-15 14:38:09' COMMENT '最后征收时间',
   `pos_tags` varchar(512) COMMENT '收藏的位置',
    PRIMARY KEY (`id`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '玩家属性表';

CREATE TABLE IF NOT EXISTS `tb_coalition_log_1` (
    `id` int unsigned NOT NULL AUTO_INCREMENT COMMENT 'id',
    `union_id` int unsigned NOT NULL COMMENT '联盟id',
    `op_rid` int unsigned NOT NULL COMMENT '操作者id',
    `target_id` int unsigned COMMENT '被操作的对象',
    `des` varchar(256) NOT NULL COMMENT '描述',
    `state` tinyint unsigned NOT NULL COMMENT '0:创建,1:解散,2:加入,3:退出,4:踢出,5:任命,6:禅让,7:修改公告',
    `ctime` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '发生时间',
    PRIMARY KEY (`id`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '联盟日志表';

CREATE TABLE IF NOT EXISTS `tb_skill_1` (
    `id` int unsigned NOT NULL AUTO_INCREMENT COMMENT 'id',
    `rid` int unsigned NOT NULL COMMENT 'rid',
    `cfgId` int unsigned NOT NULL COMMENT '技能id',
    `belong_generals` varchar(256) NOT NULL Default '[]' COMMENT '归属武将数组',
    `ctime` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '获得技能时间',
    PRIMARY KEY (`id`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '技能表';

-- ============================================================================
-- 以下为「维度觉醒」叙事/短剧/经济/降维玩法新增表（分服表用 _1，多服按 server_id 递增）
-- ============================================================================

-- 玩家短剧观看_progress
CREATE TABLE IF NOT EXISTS `tb_drama_progress_1` (
    `id` int unsigned NOT NULL AUTO_INCREMENT,
    `rid` int unsigned NOT NULL COMMENT '角色id',
    `drama_id` int unsigned NOT NULL COMMENT '短剧集id',
    `is_unlocked` tinyint NOT NULL DEFAULT 0 COMMENT '是否解锁',
    `is_watched` tinyint NOT NULL DEFAULT 0 COMMENT '是否观看',
    `watched_at` timestamp NULL DEFAULT NULL COMMENT '观看时间',
    `reward_claimed` tinyint NOT NULL DEFAULT 0 COMMENT '奖励是否领取',
    `unlock_ref_id` int unsigned NOT NULL DEFAULT 0 COMMENT '解锁节点id',
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_rid_drama` (`rid`, `drama_id`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '短剧进度表';

-- 玩家故事片段状态机
CREATE TABLE IF NOT EXISTS `tb_player_storylet_state_1` (
    `id` int unsigned NOT NULL AUTO_INCREMENT,
    `rid` int unsigned NOT NULL,
    `season_id` int unsigned NOT NULL DEFAULT 1,
    `storylet_id` int unsigned NOT NULL,
    `status` tinyint NOT NULL DEFAULT 0 COMMENT '0未触发1已触发2完成3跳过演出',
    `triggered_at` timestamp NULL DEFAULT NULL,
    `completed_at` timestamp NULL DEFAULT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_rid_storylet` (`rid`, `storylet_id`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '叙事片段状态表';

-- 维度钱包（能量/抽卡券/赛季币/加速）
CREATE TABLE IF NOT EXISTS `tb_wallet_1` (
    `id` int unsigned NOT NULL AUTO_INCREMENT,
    `rid` int unsigned NOT NULL,
    `energy` int unsigned NOT NULL DEFAULT 0 COMMENT '维度能量',
    `tickets` int unsigned NOT NULL DEFAULT 0 COMMENT '抽卡券',
    `season_coin` int unsigned NOT NULL DEFAULT 0 COMMENT '赛季币',
    `speedup_min` int unsigned NOT NULL DEFAULT 0 COMMENT '加速分钟',
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_rid` (`rid`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '维度钱包表';

-- 通用计数器（广告日限额/首充/降维次数等）
CREATE TABLE IF NOT EXISTS `tb_game_counter_1` (
    `id` int unsigned NOT NULL AUTO_INCREMENT,
    `rid` int unsigned NOT NULL,
    `scope` varchar(64) NOT NULL COMMENT '计数域',
    `num` int unsigned NOT NULL DEFAULT 0,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_rid_scope` (`rid`, `scope`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '通用计数表';

-- 玩家维度阶跃
CREATE TABLE IF NOT EXISTS `tb_role_dimension_1` (
    `id` int unsigned NOT NULL AUTO_INCREMENT,
    `rid` int unsigned NOT NULL,
    `dim_lv` int unsigned NOT NULL DEFAULT 0 COMMENT '维度等级',
    `dim_exp` int unsigned NOT NULL DEFAULT 0 COMMENT '维度经验',
    `tech_tree` varchar(1024) NOT NULL DEFAULT '[]' COMMENT '科技树JSON',
    `unlocked_dramas` varchar(512) NOT NULL DEFAULT '[]' COMMENT '已解锁短剧JSON',
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_rid` (`rid`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '玩家维度表';

-- 联盟叙事目标
CREATE TABLE IF NOT EXISTS `tb_alliance_objective_1` (
    `id` int unsigned NOT NULL AUTO_INCREMENT,
    `union_id` int unsigned NOT NULL,
    `obj_key` varchar(64) NOT NULL,
    `progress` int unsigned NOT NULL DEFAULT 0,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_union_obj` (`union_id`, `obj_key`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '联盟叙事目标表';

-- 支付订单（全局表）
CREATE TABLE IF NOT EXISTS `tb_pay_order` (
    `id` bigint unsigned NOT NULL AUTO_INCREMENT,
    `order_no` varchar(64) NOT NULL COMMENT '商户订单号',
    `rid` int unsigned NOT NULL,
    `server_id` int unsigned NOT NULL,
    `product_id` varchar(64) NOT NULL,
    `channel` varchar(16) NOT NULL,
    `amount_fen` int unsigned NOT NULL COMMENT '金额分',
    `status` tinyint NOT NULL DEFAULT 0 COMMENT '0创建1支付2发货3关闭',
    `trade_no` varchar(64) NOT NULL DEFAULT '',
    `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `paid_at` timestamp NULL DEFAULT NULL,
    `deliver_at` timestamp NULL DEFAULT NULL,
    `notify_raw` text,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_order_no` (`order_no`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '支付订单表';

-- 激励广告发奖流水（token 唯一防重放）
CREATE TABLE IF NOT EXISTS `tb_ad_reward_log` (
    `id` bigint unsigned NOT NULL AUTO_INCREMENT,
    `token` varchar(128) NOT NULL COMMENT '观看凭证',
    `rid` int unsigned NOT NULL,
    `placement` varchar(64) NOT NULL,
    `day` varchar(10) NOT NULL COMMENT 'YYYY-MM-DD',
    `reward` varchar(512) NOT NULL DEFAULT '',
    `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_token` (`token`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '广告发奖流水表';

-- 地块维度态列（降维冲击压平，兼容旧库用 ALTER）
ALTER TABLE `tb_national_map` ADD COLUMN IF NOT EXISTS `dimension_level` tinyint NOT NULL DEFAULT 0 COMMENT '地块维度态1=已压平';


-- ============================================================================
-- 扩展玩法（道具/锻造/装备/联盟领土/地图扩展）—— 与 logic/mgr/ext_mgr.go 对应
-- 服务启动时 ExtMgr.Load() 会用 xorm Sync2 自动建表，此处为等价手工 SQL
-- 表名带 _<ServerId> 后缀，实际建表请把 ${SID} 替换为 logic.server_id
-- ============================================================================

CREATE TABLE IF NOT EXISTS `tb_ext_item_${SID}` (
    `id` int unsigned NOT NULL AUTO_INCREMENT,
    `rid` int unsigned NOT NULL,
    `item_id` varchar(64) NOT NULL,
    `count` int NOT NULL DEFAULT 0,
    PRIMARY KEY (`id`),
    KEY `idx_rid` (`rid`),
    UNIQUE KEY `uk_rid_item` (`rid`, `item_id`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '扩展背包（消耗品/材料/图纸/成品装备）';

CREATE TABLE IF NOT EXISTS `tb_ext_equip_${SID}` (
    `id` int unsigned NOT NULL AUTO_INCREMENT,
    `rid` int unsigned NOT NULL,
    `general_id` int unsigned NOT NULL,
    `slot` varchar(32) NOT NULL,
    `equip_id` varchar(64) NOT NULL,
    PRIMARY KEY (`id`),
    KEY `idx_rid` (`rid`),
    UNIQUE KEY `uk_rid_general_slot` (`rid`, `general_id`, `slot`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '武将装备穿戴';

CREATE TABLE IF NOT EXISTS `tb_ext_union_state_${SID}` (
    `id` int unsigned NOT NULL AUTO_INCREMENT,
    `union_id` int unsigned NOT NULL,
    `honor` int NOT NULL DEFAULT 0,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_union` (`union_id`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '联盟领土状态（荣誉）';

CREATE TABLE IF NOT EXISTS `tb_ext_union_tech_${SID}` (
    `id` int unsigned NOT NULL AUTO_INCREMENT,
    `union_id` int unsigned NOT NULL,
    `tech_id` varchar(64) NOT NULL,
    `level` int NOT NULL DEFAULT 0,
    PRIMARY KEY (`id`),
    KEY `idx_union` (`union_id`),
    UNIQUE KEY `uk_union_tech` (`union_id`, `tech_id`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '联盟科技等级';

CREATE TABLE IF NOT EXISTS `tb_ext_union_flag_${SID}` (
    `id` int unsigned NOT NULL AUTO_INCREMENT,
    `union_id` int unsigned NOT NULL,
    `rid` int unsigned NOT NULL,
    `flag_id` varchar(64) NOT NULL,
    `x` int NOT NULL DEFAULT 0,
    `y` int NOT NULL DEFAULT 0,
    `durability` int NOT NULL DEFAULT 0,
    `build_end_at` bigint NOT NULL DEFAULT 0,
    `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_flag_id` (`flag_id`),
    KEY `idx_union` (`union_id`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '联盟旗帜';

CREATE TABLE IF NOT EXISTS `tb_ext_union_fortress_${SID}` (
    `id` int unsigned NOT NULL AUTO_INCREMENT,
    `union_id` int unsigned NOT NULL,
    `fortress_id` varchar(64) NOT NULL,
    `x` int NOT NULL DEFAULT 0,
    `y` int NOT NULL DEFAULT 0,
    `level` int NOT NULL DEFAULT 1,
    `durability` int NOT NULL DEFAULT 0,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_fortress_id` (`fortress_id`),
    KEY `idx_union` (`union_id`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '联盟要塞';

CREATE TABLE IF NOT EXISTS `tb_ext_map_owner_${SID}` (
    `id` int unsigned NOT NULL AUTO_INCREMENT,
    `kind` varchar(32) NOT NULL,
    `node_id` varchar(64) NOT NULL,
    `union_id` int unsigned NOT NULL DEFAULT 0,
    `hold_end_at` bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_kind_node` (`kind`, `node_id`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '地图扩展节点占领（关卡/圣地）';

CREATE TABLE IF NOT EXISTS `tb_ext_map_cleared_${SID}` (
    `id` int unsigned NOT NULL AUTO_INCREMENT,
    `region_id` varchar(64) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_region` (`region_id`)
)ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT '地图区域迷雾清除';

-- Lifecycle HTTP service (account, wallet, mail, chat, orders and audit).
-- Keep these definitions in sync with server/server/lifecycle/sql_store.go.
CREATE TABLE IF NOT EXISTS `lifecycle_accounts` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(64) NOT NULL,
  `nickname` VARCHAR(64) NOT NULL,
  `password_hash` VARCHAR(256) NOT NULL,
  `status` TINYINT NOT NULL DEFAULT 0,
  `created_at` DATETIME(6) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_lifecycle_username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `lifecycle_sessions` (
  `token_hash` CHAR(64) NOT NULL,
  `account_id` BIGINT UNSIGNED NOT NULL,
  `created_at` DATETIME(6) NOT NULL,
  `expires_at` DATETIME(6) NOT NULL,
  PRIMARY KEY (`token_hash`),
  KEY `idx_lifecycle_session_account` (`account_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `lifecycle_players` (
  `account_id` BIGINT UNSIGNED NOT NULL,
  `nickname` VARCHAR(64) NOT NULL,
  `state_json` LONGTEXT NOT NULL,
  `version` BIGINT NOT NULL DEFAULT 1,
  `updated_at` DATETIME(6) NOT NULL,
  PRIMARY KEY (`account_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `lifecycle_chat` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `account_id` BIGINT UNSIGNED NOT NULL,
  `nickname` VARCHAR(64) NOT NULL,
  `channel` VARCHAR(16) NOT NULL,
  `body` VARCHAR(500) NOT NULL,
  `created_at` DATETIME(6) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_lifecycle_chat_channel` (`channel`, `id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `lifecycle_orders` (
  `order_no` VARCHAR(80) NOT NULL,
  `account_id` BIGINT UNSIGNED NOT NULL,
  `product_id` VARCHAR(64) NOT NULL,
  `channel` VARCHAR(24) NOT NULL,
  `amount_cents` BIGINT NOT NULL,
  `status` VARCHAR(24) NOT NULL,
  `provider_ref` VARCHAR(128) NOT NULL DEFAULT '',
  `payload_json` LONGTEXT,
  `created_at` DATETIME(6) NOT NULL,
  `updated_at` DATETIME(6) NOT NULL,
  PRIMARY KEY (`order_no`),
  KEY `idx_lifecycle_order_account` (`account_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `lifecycle_audit` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `actor` VARCHAR(128) NOT NULL,
  `action` VARCHAR(80) NOT NULL,
  `detail` TEXT,
  `created_at` DATETIME(6) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
