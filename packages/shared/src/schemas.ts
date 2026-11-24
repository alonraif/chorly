import { z } from 'zod';
import { SHOPPING_CATEGORIES } from './shopping';

export const LocaleSchema = z.union([z.literal('en'), z.literal('he')]);
export const FamilyRoleSchema = z.union([z.literal('parent'), z.literal('child')]);

export const CreateUserSchema = z.object({
  email: z.string().email().optional(),
  displayName: z.string().min(1),
  password: z.string().min(8).optional(),
  role: FamilyRoleSchema,
  locale: LocaleSchema.default('he'),
  isAway: z.boolean().default(false),
});

export const UpdateUserSchema = CreateUserSchema.partial();

// Notification types a member can turn off. Missing keys mean "on".
export const NOTIFICATION_PREFS = [
  'readyForApproval',
  'approved',
  'rejected',
  'choreChanges',
  'morning',
  'dueSoon',
  'overdue',
  'parentDigest',
  'weekly',
  'placeAlerts',
  'arrivalNudge',
  'errands',
  'pokes',
  'deviceAlerts',
  'placeRecap',
  'shopping',
  'reminders',
] as const;
export type NotificationPref = (typeof NOTIFICATION_PREFS)[number];
export const NotificationPrefsSchema = z
  .object(Object.fromEntries(NOTIFICATION_PREFS.map((k) => [k, z.boolean()])) as Record<NotificationPref, z.ZodBoolean>)
  .partial()
  .strict();
export type NotificationPrefs = z.infer<typeof NotificationPrefsSchema>;

export function wantsNotification(prefs: unknown, pref: NotificationPref) {
  return (prefs as NotificationPrefs | null | undefined)?.[pref] !== false;
}

export const OneTimeScheduleSchema = z.object({
  type: z.literal('one_time'),
  oneTimeDueAt: z.string().datetime(),
  gracePeriodMinutes: z.number().int().min(0).default(60),
});

export const RepeatingCalendarScheduleSchema = z.object({
  type: z.literal('repeating_calendar'),
  rrule: z.string().min(1),
  dueTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  endsAt: z.string().datetime().optional(),
  gracePeriodMinutes: z.number().int().min(0).default(60),
});

export const RepeatingAfterCompletionScheduleSchema = z.object({
  type: z.literal('repeating_after_completion'),
  intervalDays: z.number().int().positive(),
  dueTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  endsAt: z.string().datetime().optional(),
  gracePeriodMinutes: z.number().int().min(0).default(60),
});

export const ChoreScheduleSchema = z.discriminatedUnion('type', [
  OneTimeScheduleSchema,
  RepeatingCalendarScheduleSchema,
  RepeatingAfterCompletionScheduleSchema,
]);

// 'together': everyone is on the same occurrence, and one check-off finishes it for all of them.
export const AssignmentModeSchema = z.union([z.literal('fixed'), z.literal('round_robin'), z.literal('together')]);

export const AssignmentConfigSchema = z.object({
  mode: AssignmentModeSchema,
  shared: z.boolean().default(false),
  skipAwayUsers: z.boolean().default(true),
  assigneeIds: z.array(z.string().min(1)).min(1),
});

// 'at_place': can only be marked done while at the place. 'visited': a visit that day is the proof.
export const PlaceRuleSchema = z.union([z.literal('at_place'), z.literal('visited')]);

export const ChoreDefinitionBaseSchema = z.object({
  title_en: z.string().min(1),
  title_he: z.string().min(1),
  hasReward: z.boolean().default(false),
  rewardAmount: z.string().optional(),
  allowNotes: z.boolean().default(true),
  allowPhotoProof: z.boolean().default(false),
  schedule: ChoreScheduleSchema,
  assignment: AssignmentConfigSchema,
  requiredPlaceId: z.string().min(1).nullable().optional(),
  placeRule: PlaceRuleSchema.nullable().optional(),
});

export const CreateChoreDefinitionSchema = ChoreDefinitionBaseSchema;
export const UpdateChoreDefinitionSchema = ChoreDefinitionBaseSchema.partial();

export const InstanceListQuerySchema = z.object({
  from: z.string().datetime(),
  to: z.string().datetime(),
  userId: z.string().optional(),
});

export const MarkDoneSchema = z.object({
  note: z.string().trim().min(1).optional(),
  photoKeys: z.array(z.string().min(1)).max(1).optional(),
});

export const UndoDoneSchema = z.object({});

export const ApproveInstanceSchema = z.object({
  rewardAmount: z.string().optional(),
});

export const RejectInstanceSchema = z.object({
  reason: z.string().trim().min(1).max(300).optional(),
});

export const LocationReportSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative().nullish(),
  battery: z.number().int().min(0).max(100).nullish(),
  charging: z.boolean().nullish(),
  // Metres per second; some devices report a negative number when they don't know.
  speed: z.number().nullish(),
  // Degrees clockwise from north, the way the phone is travelling.
  heading: z.number().min(0).max(360).nullish(),
  // How old the fix was when it was sent, measured on the phone's own clock so a wrong clock can't skew it.
  ageMs: z.number().int().min(0).max(24 * 60 * 60_000).nullish(),
  // The Android app reports in the background; a browser only while it's open.
  source: z.union([z.literal('native'), z.literal('web')]).nullish(),
});

export const SharingModeSchema = z.union([z.literal('exact'), z.literal('blurred'), z.literal('paused')]);

export const LocationSettingsSchema = z
  .object({
    mode: SharingModeSchema,
    // Minutes of sharing from now; null means until the member stops it.
    durationMinutes: z.number().int().min(1).max(60 * 24 * 7).nullable(),
    recap: z.boolean(),
    // Whether the family can see where they went over the last day.
    trail: z.boolean(),
  })
  .partial()
  .strict();

// "Check in now": asks a family member's phone for a fresh position.
export const LocateSchema = z.object({ userId: z.string().min(1) });

export const PlaceKindSchema = z.union([
  z.literal('home'),
  z.literal('school'),
  z.literal('work'),
  z.literal('fun'),
  z.literal('store'),
  z.literal('other'),
]);

const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);

export const PlaceInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  kind: PlaceKindSchema.default('other'),
  note: z.string().trim().max(200).nullish(),
  lat,
  lng,
  radiusM: z.number().int().min(50).max(1000).default(150),
  // Paid to a child once a day when they arrive.
  rewardAmount: z.string().regex(/^\d+(\.\d{1,2})?$/).nullish(),
});
export const UpdatePlaceSchema = PlaceInputSchema.partial();

export const GeocodeSchema = z.object({
  query: z.string().trim().min(2).max(200),
  language: z.string().max(10).optional(),
  // Ranks results around here, so "Herzl 12" means the one in the family's own town.
  near: z.object({ lat, lng }).optional(),
});

export const TripSchema = z.object({
  placeId: z.string().min(1),
  mode: z.union([z.literal('walk'), z.literal('drive')]),
});

export const ErrandInputSchema = z.object({
  title: z.string().trim().min(1).max(80),
  note: z.string().trim().max(200).nullish(),
  lat,
  lng,
});

export const MapTagInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  emoji: z.string().trim().min(1).max(8),
  lat,
  lng,
});
export const UpdateMapTagSchema = MapTagInputSchema.partial();

export const POKE_KINDS = ['wave', 'comeHome', 'dinner', 'onMyWay', 'thinking'] as const;
export const PokeSchema = z.object({
  userId: z.string().min(1),
  kind: z.enum(POKE_KINDS),
});

export const ShoppingAddSchema = z.object({
  name: z.string().trim().min(1).max(80),
});

export const ShoppingUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    quantity: z.string().trim().max(30).nullable(),
    note: z.string().trim().max(200).nullable(),
    category: z.enum(SHOPPING_CATEGORIES),
    urgent: z.boolean(),
  })
  .partial()
  .strict();

// How long a location share link can last, in minutes: 1 hour, 8 hours, 1 day, 3 days, 7 days.
export const LOCATION_SHARE_DURATIONS = [60, 480, 1440, 4320, 10080] as const;
export const LOCATION_SHARE_MAX_FAILED_PINS = 4;

export const CreateLocationShareSchema = z
  .object({
    userIds: z.array(z.string().min(1)).min(1).max(20),
    durationMinutes: z.union([z.literal(60), z.literal(480), z.literal(1440), z.literal(4320), z.literal(10080)]),
    label: z.string().trim().max(40).optional(),
  })
  .strict();
export type CreateLocationShare = z.infer<typeof CreateLocationShareSchema>;

export const SharePinSchema = z.object({ pin: z.string().regex(/^\d{4}$/) }).strict();

// The family's Mashov (school system) login. The password is only sent when it changes.
export const MashovSettingsSchema = z
  .object({
    semel: z.string().trim().regex(/^\d{1,8}$/),
    year: z.string().trim().regex(/^\d{4}$/),
    username: z.string().trim().min(1).max(100),
    password: z.string().min(1).max(200).optional(),
    enabled: z.boolean().default(true),
    dueTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('19:00'),
    hasReward: z.boolean().default(false),
    rewardAmount: z.string().regex(/^\d{1,6}(\.\d{1,2})?$/).nullable().optional(),
  })
  .strict();
export type MashovSettings = z.infer<typeof MashovSettingsSchema>;

export const MashovLinksSchema = z
  .object({
    links: z
      .array(
        z
          .object({
            userId: z.string().min(1),
            studentGuid: z.string().trim().min(1).max(100),
            displayName: z.string().trim().max(100).optional(),
          })
          .strict(),
      )
      .max(20),
  })
  .strict();
export type MashovLinks = z.infer<typeof MashovLinksSchema>;
