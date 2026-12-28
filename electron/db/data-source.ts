import 'reflect-metadata';
import {DataSource} from 'typeorm';
import {join} from 'node:path';
import {
  ChatMessage,
  EnvironmentVariable,
  ModelProvider,
  Setting,
  Workflow,
  WorkflowConnection,
  WorkflowNode,
} from './entities.js';

export const entities = [
  Workflow,
  WorkflowNode,
  WorkflowConnection,
  EnvironmentVariable,
  ModelProvider,
  ChatMessage,
  Setting,
];

export function createDataSource(userDataDir: string): DataSource {
  return new DataSource({
    type: 'better-sqlite3',
    database: join(userDataDir, 'aiflow.db'),
    entities,
    synchronize: true,
    logging: false,
  });
}

export type AppDataSource = DataSource;
