import { UserRole } from '@aegis/shared';
import { hashPassword } from '../utils/crypto';
import type { ApprovalRecord, AuditEventRecord, UserRecord, WorkflowRecord } from './types';

function createSeedUsers(): UserRecord[] {
  const now = new Date().toISOString();
  // Demo password hashes derived with Node scrypt for local zero-config startup.
  return [
    {
      id: 'usr_admin_1',
      email: 'admin@aegis-demo.local',
      name: 'Siddharth Rao',
      role: UserRole.ADMIN,
      passwordHash: hashPassword('AegisDemo!2026'),
      isActive: true,
      createdAt: now,
    },
    {
      id: 'usr_approver_1',
      email: 'approver@aegis-demo.local',
      name: 'Ananya Sharma',
      role: UserRole.APPROVER,
      passwordHash: hashPassword('AegisDemo!2026'),
      isActive: true,
      createdAt: now,
    },
    {
      id: 'usr_operator_1',
      email: 'operator@aegis-demo.local',
      name: 'Rohan Mehta',
      role: UserRole.OPERATOR,
      passwordHash: hashPassword('AegisDemo!2026'),
      isActive: true,
      createdAt: now,
    },
    {
      id: 'usr_auditor_1',
      email: 'auditor@aegis-demo.local',
      name: 'Kavya Iyer',
      role: UserRole.AUDITOR,
      passwordHash: hashPassword('AegisDemo!2026'),
      isActive: true,
      createdAt: now,
    },
  ];
}

export class InMemoryDatabase {
  public readonly users = new Map<string, UserRecord>();
  public readonly usersByEmail = new Map<string, string>();
  public readonly workflows = new Map<string, WorkflowRecord>();
  public readonly approvals = new Map<string, ApprovalRecord>();
  public readonly auditEvents: AuditEventRecord[] = [];

  constructor() {
    for (const user of createSeedUsers()) {
      this.users.set(user.id, user);
      this.usersByEmail.set(user.email.toLowerCase(), user.id);
    }
  }

  public findUserByEmail(email: string): UserRecord | undefined {
    const id = this.usersByEmail.get(email.toLowerCase());
    return id ? this.users.get(id) : undefined;
  }

  public findUserById(id: string): UserRecord | undefined {
    return this.users.get(id);
  }

  public addUser(user: UserRecord): UserRecord {
    this.users.set(user.id, user);
    this.usersByEmail.set(user.email.toLowerCase(), user.id);
    return user;
  }
}

export const memoryDb = new InMemoryDatabase();
