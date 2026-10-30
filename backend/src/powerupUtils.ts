import { Pool, PoolClient } from 'pg';

export type PowerUpType = 'retry' | 'shield' | 'xp_125' | 'xp_150' | 'xp_200';
export type QuestRewardCadence = 'daily' | 'weekly' | 'permanent';
export type DbClient = Pool | PoolClient;

export const POWERUP_CONFIG: Record<PowerUpType, {
  label: string;
  inventoryColumn: string;
  multiplier?: number;
  lessons?: number;
}> = {
  retry: { label: 'Retry', inventoryColumn: 'retry_count' },
  shield: { label: 'Shield', inventoryColumn: 'shield_count' },
  xp_125: { label: '1.25× XP Multiplier', inventoryColumn: 'xp_125_count', multiplier: 1.25, lessons: 20 },
  xp_150: { label: '1.5× XP Multiplier', inventoryColumn: 'xp_150_count', multiplier: 1.5, lessons: 10 },
  xp_200: { label: '2× XP Multiplier', inventoryColumn: 'xp_200_count', multiplier: 2, lessons: 5 }
};

const POWERUP_TYPES = Object.keys(POWERUP_CONFIG) as PowerUpType[];

// Ensure account has inventory and active power-up records
export async function ensurePowerupRows(client: DbClient, userId: number): Promise<void> {
  await client.query(
    `INSERT INTO user_powerup_inventory (user_id)
     VALUES ($1)
     ON CONFLICT (user_id) DO NOTHING`,
    [userId]
  );
  await client.query(
    `INSERT INTO user_powerup_state (user_id)
     VALUES ($1)
     ON CONFLICT (user_id) DO NOTHING`,
    [userId]
  );
}

// Load account role for permission checks
export async function getAccountType(client: DbClient, userId: number): Promise<'student' | 'teacher'> {
  const result = await client.query('SELECT account_type FROM users WHERE id = $1', [userId]);
  return result.rows[0]?.account_type === 'teacher' ? 'teacher' : 'student';
}

// Determine power-up reward for completed quest
export function questPowerupReward(code: string, cadence: QuestRewardCadence): { type: PowerUpType; label: string; quantity: number } | null {
  if (cadence === 'permanent') return null;
  let hash = 0;
  for (let index = 0; index < code.length; index += 1) {
    hash = ((hash * 31) + code.charCodeAt(index)) >>> 0;
  }
  const type = POWERUP_TYPES[hash % POWERUP_TYPES.length];
  return {
    type,
    label: POWERUP_CONFIG[type].label,
    quantity: cadence === 'weekly' ? 2 : 1
  };
}

// Add reward to student power-up inventory
export async function addPowerup(client: DbClient, userId: number, type: PowerUpType, quantity: number): Promise<void> {
  await ensurePowerupRows(client, userId);
  const column = POWERUP_CONFIG[type].inventoryColumn;
  await client.query(
    `UPDATE user_powerup_inventory
     SET ${column} = ${column} + $1, updated_at = CURRENT_TIMESTAMP
     WHERE user_id = $2`,
    [quantity, userId]
  );
}
