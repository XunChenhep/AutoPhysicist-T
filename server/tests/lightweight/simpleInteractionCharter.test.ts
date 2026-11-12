import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "../../..");
const charter = readFileSync(path.join(root, "docs/autophysicist-design-charter.md"), "utf8");

test("AP-UX-001 fixes the owner-approved simple interaction without new mandatory controls", () => {
  assert.match(charter, /简化交互定稿：2026-10-20 \/ AP-UX-001/);
  assert.match(charter, /新建任务只要求输入 arXiv 号或来源论文/);
  assert.match(charter, /主界面不再显示 User goal 创建表单、追加面板/);
  assert.match(charter, /主界面不再提供 Pause after 控件/);
  assert.match(charter, /输入 1：从当前待运行位置完成一站/);
  assert.match(charter, /输入 2：.*复用现有 Redo/);
  assert.match(charter, /重做关闭 Auto，交付后仍停下/);
  assert.match(charter, /调用和用量累计，不退款、不清零/);
  assert.match(charter, /意见原样留痕并只作为本轮重做的指令，不写入全局 User goal/);
  assert.match(charter, /不在页面加载、刷新或读取任务时偷偷修改旧配置/);
  assert.match(charter, /未经用户明确同意，不得新增或恢复主界面组件、面板、开关、必填项或操作步骤/);
  assert.match(charter, /不能先做后补写总章/);
  assert.match(charter, /实现与回归测试/);
  assert.match(charter, /简化显示补充：2026-10-21 \/ AP-UX-001/);
  assert.match(charter, /普通页面移除整块 Run settings.*Usage 行，只保留 ChairAI 作为模型选择入口/);
  assert.match(charter, /不删除后台预算、传输、超时、输出大小与累计用量机制/);
  assert.match(charter, /不改变已有恢复出口、旧任务配置、调用记录或生成产物，不新增替代组件/);
  assert.match(charter, /新任务的评审默认跟随作者模型/);
  assert.match(charter, /不在加载、刷新或读取旧任务时偷偷清空或重写/);
  assert.match(charter, /不会|不暗中切换/);
  assert.match(charter, /不因隐藏设置而取消保护或自动增加额度/);
  assert.match(charter, /已交付填充与界面保全补充：2026-10-21 \/ AP-UX-001/);
  assert.match(charter, /当前已获批准的全部界面功能、控件、入口、布局、名称、可见性和状态反馈均须保留/);
  assert.match(charter, /未经用户明确允许，不得删除、隐藏、改名、移位、替换、禁用、削弱或重新设计现有界面/);
  assert.match(charter, /本任务已完整交付的阶段使用深绿色填充，永久纳入既有阶段导航的回归保护/);
  assert.match(charter, /深绿色仅表示阶段已交付，不代表科学结论正确、论文获准投稿或 journal level/);
  assert.match(charter, /当前、未开始、技术暂停、继承阶段和未完整交付阶段的既有状态含义、文字与配色保持不变/);
  assert.match(charter, /重做机制撤销当前交付时移除该阶段填充，再次完整交付后恢复/);
});

test("2026-10-23 narrowly approves manuscript shortcut and known stage active time without relaxing the interaction freeze", () => {
  assert.match(charter, /只在 Artifact Actions 顶部增加一个小单元/);
  assert.match(charter, /原 Research state 内的稿件入口、全部原操作和其他界面保留/);
  assert.match(charter, /不自动触发编译或模型调用/);
  assert.match(charter, /阶段各次请求和工具操作的可核实活动区间/);
  assert.match(charter, /并发区间只计一次/);
  assert.match(charter, /不计用户等待或关机间隔/);
  assert.match(charter, /请求活动区保留本次请求的独立计时、剩余时限、延长和取消/);
  assert.match(charter, /各 350 秒门槛、并发 12/);
  assert.match(charter, /重新探测不静默改写任务已配置的解释器/);
  assert.match(charter, /有图、无图和图像缺失分别回归/);
  assert.match(charter, /旧任务与其原 PDF 保留原字节/);
});
