import { Injectable } from '@nestjs/common';

/**
 * 统一业务时钟（Asia/Shanghai）。
 * - 正常：使用系统真实时间
 * - 自动化测试/演示：通过 APP_FAKE_NOW 固定业务时间（ISO 8601）
 */
@Injectable()
export class ClockService {
  now(): Date {
    const fake = process.env.APP_FAKE_NOW?.trim();
    if (fake) {
      const d = new Date(fake);
      if (!Number.isNaN(d.getTime())) return d;
    }
    return new Date();
  }

  /** 业务日期 YYYY-MM-DD（Asia/Shanghai） */
  bizDate(at: Date = this.now()): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(at);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  }

  /** 业务日期对应的 DateTime（UTC 零点，仅用于 Prisma @db.Date 写入） */
  bizDateValue(at: Date = this.now()): Date {
    return new Date(`${this.bizDate(at)}T00:00:00.000Z`);
  }

  addSeconds(at: Date, seconds: number): Date {
    return new Date(at.getTime() + seconds * 1000);
  }
}