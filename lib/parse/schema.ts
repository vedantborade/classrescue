import { z } from 'zod';
import type { DayData } from '@/lib/engine/types';

export const HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export const parseRequestSchema = z.object({
  message: z.string().trim().min(1, 'Please describe what went wrong.').max(500, 'Message must be 500 characters or fewer.'),
});

export function createParseResponseSchema(data: DayData) {
  const validResourceIds = [
    ...data.teachers.map((t) => t.id),
    ...data.rooms.map((r) => r.id),
  ];

  const resourceIdEnum =
    validResourceIds.length >= 1
      ? z.enum(validResourceIds as [string, ...string[]])
      : z.string();

  const disruptionSchema = z.object({
    resourceId: resourceIdEnum,
    from: z.string().regex(HHMM_REGEX, 'Expected HH:MM'),
    to: z.string().regex(HHMM_REGEX, 'Expected HH:MM'),
  });

  return z.object({
    kind: z.enum(['disruption', 'clarify', 'unsupported']),
    disruptions: z.array(disruptionSchema),
    question: z.string().optional(),
    options: z.array(z.string()).max(4).optional(),
    understoodAs: z.string(),
    parser: z.enum(['gemini', 'offline']),
  });
}

export function createGeminiJsonSchema(data: DayData) {
  const validResourceIds = [
    ...data.teachers.map((t) => t.id),
    ...data.rooms.map((r) => r.id),
  ];

  return {
    type: 'object',
    properties: {
      kind: {
        type: 'string',
        enum: ['disruption', 'clarify', 'unsupported'],
      },
      disruptions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            resourceId: {
              type: 'string',
              enum: validResourceIds,
            },
            from: {
              type: 'string',
              description: 'Start time in 24-hour HH:MM format (e.g. 10:00, 11:00, 12:00, 13:00)',
            },
            to: {
              type: 'string',
              description: 'End time in 24-hour HH:MM format (e.g. 11:00, 12:00, 13:00)',
            },
          },
          required: ['resourceId', 'from', 'to'],
          additionalProperties: false,
        },
      },
      question: {
        type: 'string',
        description: 'Short clarifying question when kind is clarify',
      },
      options: {
        type: 'array',
        items: { type: 'string' },
        description: '2 to 4 short option chips when kind is clarify',
      },
      understoodAs: {
        type: 'string',
        description: 'Short plain-English summary of what was understood',
      },
    },
    required: ['kind', 'disruptions', 'understoodAs'],
    additionalProperties: false,
  };
}

export interface ParseResult {
  kind: 'disruption' | 'clarify' | 'unsupported';
  disruptions: { resourceId: string; from: string; to: string }[];
  question?: string;
  options?: string[];
  understoodAs: string;
  parser: 'gemini' | 'offline';
}
