import { daysBetween, koreanDate } from './dates';
import { formatWon } from './tax';

export const REMINDER_KINDS = ['d3', 'due', 'overdue1', 'overdue2'] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];
export const CHANNELS = ['kakao', 'sms', 'email'] as const;
export type Channel = (typeof CHANNELS)[number];

export interface ReminderContext {
  sellerName: string;
  clientName: string;
  contactName: string;
  number: string;
  total: number;
  dueDate: string;
  bank: string;
  link: string;
  today: string;
}

export interface Reminder {
  subject: string;
  body: string;
}

/** 오늘 기준으로 가장 알맞은 문구. */
export function suggestKind(dueDate: string, today: string): ReminderKind {
  const late = daysBetween(dueDate, today);
  if (late >= 7) return 'overdue2';
  if (late > 0) return 'overdue1';
  return late === 0 ? 'due' : 'd3';
}

/** 거래처는 국내 업체이므로 화면 언어와 관계없이 문구는 항상 한국어다. */
export function buildReminder(kind: ReminderKind, channel: Channel, c: ReminderContext): Reminder {
  const to = c.contactName ? `${c.clientName} ${c.contactName}님` : `${c.clientName} 담당자님`;
  const amount = formatWon(c.total);
  const due = koreanDate(c.dueDate);
  const left = daysBetween(c.today, c.dueDate);
  const late = Math.max(0, -left);
  const lateText = late > 0 ? `${late}일 지났습니다` : '지났습니다';
  const when = left > 0 ? `${left}일 뒤인 ${due}` : due;

  const copy: Record<ReminderKind, { subject: string; short: string; lead: string; close: string }> = {
    d3: {
      subject: `[${c.sellerName}] 입금 예정일 안내 (${due})`,
      short: `${when}이 입금 예정일입니다.`,
      lead: `청구 드린 건의 입금 예정일이 ${when}이라 미리 안내드립니다.`,
      close: '이미 처리하셨다면 링크에서 입금 완료를 알려주세요. 감사합니다.',
    },
    due: {
      subject: `[${c.sellerName}] 오늘은 입금 예정일입니다`,
      short: `오늘(${due})이 입금 예정일입니다.`,
      lead: `청구 드린 건의 입금 예정일이 오늘(${due})이라 안내드립니다.`,
      close: '입금 후 링크에서 입금 완료를 눌러주시면 바로 확인하겠습니다. 감사합니다.',
    },
    overdue1: {
      subject: `[${c.sellerName}] 입금 확인 요청드립니다 (${c.number})`,
      short: `입금 예정일(${due})이 ${lateText}. 확인 부탁드립니다.`,
      lead: `입금 예정일(${due})이 ${lateText}. 아직 입금이 확인되지 않아 연락드립니다. 바쁘신 중에 놓치셨을 수 있어 다시 안내드리니 확인 부탁드립니다.`,
      close: '이미 입금하셨다면 입금자명과 일시를 알려주세요. 일정 조정이 필요하시면 편하게 말씀해 주세요.',
    },
    overdue2: {
      subject: `[${c.sellerName}] 미납 대금 납부 요청 (${c.number})`,
      short: `미납 대금 납부를 요청드립니다. 입금 예정일(${due})이 ${lateText}.`,
      lead: `입금 예정일(${due})이 ${lateText}. 앞선 안내에도 입금이 확인되지 않아 다시 요청드립니다. 이 안내를 받으신 날부터 3영업일 안에 입금해 주시기 바랍니다.`,
      close: '기한 내 입금이 어려우시면 입금 가능한 날짜를 회신해 주세요. 회신과 입금이 모두 없으면 계약에 따른 후속 절차를 검토할 수밖에 없습니다.',
    },
  };
  const t = copy[kind];
  if (channel === 'sms') {
    return { subject: t.subject, body: `[${c.sellerName}] ${to}, ${t.short}\n${amount}\n${c.bank}\n${c.link}` };
  }
  const facts = [`· 청구번호: ${c.number}`, `· 입금액: ${amount}`, `· 입금 예정일: ${due}`, `· 입금 계좌: ${c.bank}`].join('\n');
  if (channel === 'kakao') {
    return { subject: t.subject, body: `안녕하세요, ${to}. ${c.sellerName}입니다.\n\n${t.lead}\n\n${facts}\n\n청구 내역 보기\n${c.link}\n\n${t.close}` };
  }
  return { subject: t.subject, body: `${to}께\n\n안녕하세요, ${c.sellerName}입니다.\n${t.lead}\n\n${facts}\n· 청구 내역: ${c.link}\n\n${t.close}\n\n${c.sellerName} 드림` };
}
