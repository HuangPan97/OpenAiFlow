import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

@Entity('Workflows')
export class Workflow {
  @PrimaryColumn('text')
  id!: string;

  @Column('text')
  name!: string;

  @Column('text', { default: '' })
  description!: string;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;

  /** 手动排序值，越小越靠前；新建流程取当前最小值 - 1 置顶 */
  @Column('integer', { default: 0 })
  sortOrder!: number;

  @OneToMany(() => WorkflowNode, (node) => node.workflow, { cascade: true })
  nodes!: WorkflowNode[];

  @OneToMany(() => WorkflowConnection, (conn) => conn.workflow, { cascade: true })
  connections!: WorkflowConnection[];
}

@Entity('Nodes')
export class WorkflowNode {
  @PrimaryColumn('text')
  id!: string;

  @Column('text')
  workflowId!: string;

  @ManyToOne(() => Workflow, (workflow) => workflow.nodes, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workflowId' })
  workflow!: Workflow;

  /** React Flow 节点类型：browserAction / condition / input / output / aiTransform ... */
  @Column('text')
  type!: string;

  @Column('text')
  label!: string;

  @Column('real', { default: 0 })
  positionX!: number;

  @Column('real', { default: 0 })
  positionY!: number;

  /** 节点业务参数 JSON 字符串（如 action、selector、value 等） */
  @Column('text', { default: '{}' })
  dataJson!: string;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

@Entity('Connections')
export class WorkflowConnection {
  @PrimaryColumn('text')
  id!: string;

  @Column('text')
  workflowId!: string;

  @ManyToOne(() => Workflow, (workflow) => workflow.connections, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workflowId' })
  workflow!: Workflow;

  @Column('text')
  source!: string;

  @Column('text', { nullable: true })
  sourceHandle!: string | null;

  @Column('text')
  target!: string;

  @Column('text', { nullable: true })
  targetHandle!: string | null;

  @CreateDateColumn()
  createdAt!: Date;
}

export type VariableType = 'text' | 'password';

@Entity('EnvironmentVariables')
@Unique('UQ_env_scope_key', ['workflowId', 'key'])
export class EnvironmentVariable {
  @PrimaryColumn('text')
  id!: string;

  /** 空字符串表示全局环境变量，否则为所属流程 ID */
  @Column('text', { default: '' })
  workflowId!: string;

  @Column('text')
  key!: string;

  @Column('text', { default: 'text' })
  type!: VariableType;

  /** password 类型存 AES-256-GCM 密文；text 类型存明文 */
  @Column('text', { default: '' })
  value!: string;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

@Entity('ModelProviders')
export class ModelProvider {
  @PrimaryColumn('text')
  id!: string;

  /** 预设提供商标识（如 openai / deepseek），自定义提供商为 null */
  @Column('text', { nullable: true, unique: true })
  presetKey!: string | null;

  @Column('text')
  name!: string;

  @Column('text')
  baseUrl!: string;

  /** 所有 API Key 均使用 AES-256-GCM 加密存储 */
  @Column('text', { nullable: true })
  apiKeyEncrypted!: string | null;

  @Column('integer', { default: 0 })
  isPreset!: number;

  /** API 格式：openai-chat / openai-responses / anthropic */
  @Column('text', { default: 'openai-chat' })
  apiFormat!: string;

  /** 是否由用户填写完整请求地址（含 /chat/completions） */
  @Column('integer', { default: 0 })
  fullUrl!: number;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

/** 渠道商下的单个模型配置：一个渠道商可有多款模型 */
@Entity('ModelConfigs')
export class ModelConfig {
  @PrimaryColumn('text')
  id!: string;

  @Column('text')
  providerId!: string;

  @ManyToOne(() => ModelProvider, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'providerId' })
  provider!: ModelProvider;

  @Column('text')
  modelName!: string;

  /** 模型展示名称，为空时界面展示 modelName */
  @Column('text', { nullable: true })
  displayName!: string | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

@Entity('Settings')
export class Setting {
  @PrimaryColumn('text')
  key!: string;

  @Column('text', { nullable: true })
  value!: string | null;
}

export type ChatRole = 'user' | 'assistant' | 'system';

@Entity('ChatMessages')
export class ChatMessage {
  @PrimaryColumn('text')
  id!: string;

  @Column('text')
  workflowId!: string;

  @ManyToOne(() => Workflow, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workflowId' })
  workflow!: Workflow;

  @Column('text')
  role!: ChatRole;

  @Column('text')
  content!: string;

  /** 用户发起录制结果对话时附带的结构化步骤日志 JSON */
  @Column('text', { nullable: true })
  recordingJson!: string | null;

  @CreateDateColumn()
  createdAt!: Date;
}
