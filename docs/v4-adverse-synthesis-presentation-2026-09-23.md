# 已留存的证据不足综合产物展示

Evidence Synthesis 可以完整记录 `close_evidence_insufficient` 回答及阶段成果，同时保持阶段 `failed`、`scientificAcceptance: false`。此前正式展示入口只允许正面阶段及精确绑定的负面 Data / Derivation 产物，导致这种综合产物无法生成 PDF。

本次仅增加独立展示配方 `evidence-synthesis-adverse-reader-v1`，不修改工作流、科学协议、作者回答、产物内容、阶段状态、调用额度或截止时间。

## 精确绑定

新配方仅支持本会话留存的 failed Evidence Synthesis，要求：

- 唯一、精确登记的 `evidence_synthesis:evidence_synthesis` 及规范内容哈希，作者为原模型或外部供应作者。
- 唯一 evidence-insufficient 问题及阶段原理由；通过其 `decisionAttemptId` 找到唯一已接收最终尝试，保留合法访问、返修、续写历史。
- 原始回答字节与响应哈希一致；严格 JSON 或完整围栏 JSON 的阶段、关闭决定、已完成边界评估、唯一成果及完整成果内容与登记记录一致，不修复原文。
- 原始手工科学协议、冻结输入和提示词哈希一致；声明已读与引证限于已供应的、唯一且哈希正确的记录。不将这类机械一致性认定为独立阅读证明。
- 精确机械降级产物的身份、哈希、同一次尝试、原始回答、关闭理由和 `scientificAcceptance: false` 一致。可存在的旧拒绝诊断完整保存。

继承的综合产物尚未扩展来源链验证，因此新配方明确拒绝这类继承展示；既有 Data / Derivation 继承配方保持原样。技术失败、未接收回答、其他阶段和其他关闭决定均不获得此展示资格。

## 文件与读回

`synthesisSnapshot` 与其哈希写入独立追加的展示回执，包含原始响应、冻结输入哈希、诊断元数据与绑定。JSON 和 TXT 中科学内容逐值保留；PDF 前置 “Evidence insufficient. Stage not scientifically accepted.”，随后使用既有结构化阅读版和安全数学规则展示全部科学字段、原始决定与展示来源。未知科学字段和未知原始响应字段继续显示。

原始响应与科学产物不是新的作者改写；PDF 成功不代表科学通过或期刊候选稿。回执读回检查内层绑定、初始和最终记录一致性，并与当前同一次已记录尝试比对。打开文件和复制路径共用精确文件哈希检查。旧 generic、Data、Derivation 配方及已有文件不被改写。

## 验证边界

针对性测试覆盖正式显示、原文/科学 JSON 保留、安全公式、未知字段、合法后续尝试、错误或重复身份、陈旧/篡改绑定、重新计算哈希后的回执替换、读回和无科学状态变更。合成 PDF 字节仅验证展示服务与回执，不证明真实排版质量。

当前冻结 Evidence Synthesis 的实际绑定已离线验证。真实 PDF 的编译、文本及逐页视觉结果，部署身份、调用数和后续 Final Report 边界由本轮运行报告记录；此设计说明不预先宣称实物排版通过。
