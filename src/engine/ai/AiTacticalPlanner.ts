import { TankRegistry, tankRegistry } from '../../registry/TankRegistry.js';
import type { ReadonlyMatchView } from '../core/MatchViews.js';
import { HazardZone } from '../entities/HazardZone.js';
import { Tank } from '../entities/Tank.js';
import type { AiDifficulty } from '../entities/Tank.js';
import type { WeaponSlot } from '../weapons/WeaponBehavior.js';
import { buildWeaponSeeds } from '../weapons/WeaponPipeline.js';
import { simulateProjectileProbe } from './TrajectoryProbe.js';

export interface AiMovePlan {
  readonly moveDir: -1 | 0 | 1;
  readonly moveSteps: number;
}

export interface AiShotPlan {
  readonly weaponSlot: WeaponSlot;
  readonly facing: 1 | -1;
  readonly angleDeg: number;
  readonly power: number;
}

function dispersionForDifficulty(diff: AiDifficulty): { angleJitter: number; powerJitter: number } {
  if (diff === 'easy') {
    return { angleJitter: 7, powerJitter: 12 };
  }
  if (diff === 'normal') {
    return { angleJitter: 2.5, powerJitter: 4.5 };
  }
  return { angleJitter: 0.7, powerJitter: 1.2 };
}

/**
 * Two-phase AI tactical planner separating movement planning from post-movement
 * ballistic search so aiming always evaluates from the tank's final settled pose.
 */
export class AiTacticalPlanner {
  private readonly defaultTankRegistry: TankRegistry;

  constructor(tankReg: TankRegistry = tankRegistry) {
    this.defaultTankRegistry = tankReg;
  }

  public planMovement(view: ReadonlyMatchView, slotIndex: number): AiMovePlan {
    const aiView = view.combatants.find((c) => c.slotIndex === slotIndex);
    if (!aiView || !aiView.alive) {
      return { moveDir: 0, moveSteps: 0 };
    }

    const chassis = this.defaultTankRegistry.get(aiView.tankId).chassis;
    const aiTank = Tank.fromSnapshot(aiView, chassis);
    const center = aiTank.getCenter();
    const standingInHazard = view.hazards.some((h) =>
      HazardZone.fromDTO(h).containsPoint(center.x, center.y, 14),
    );

    if (standingInHazard && aiView.fuel > 20) {
      return {
        moveDir: aiView.x < view.terrain.width / 2 ? 1 : -1,
        moveSteps: 8,
      };
    }

    if (aiView.fuel < 35) {
      return { moveDir: 0, moveSteps: 0 };
    }

    let nearest: (typeof view.combatants)[number] | null = null;
    let nearestDistSq = Infinity;
    for (const enemy of view.combatants) {
      if (!enemy.alive || enemy.team === aiView.team) {
        continue;
      }
      const dx = enemy.x - aiView.x;
      const dy = enemy.y - aiView.y;
      const distSq = dx * dx + dy * dy;
      if (distSq < nearestDistSq) {
        nearest = enemy;
        nearestDistSq = distSq;
      }
    }
    if (!nearest) {
      return { moveDir: 0, moveSteps: 0 };
    }

    // Avoid walking right off map bounds
    const edgeMargin = 140;
    if (aiView.x < edgeMargin) {
      return { moveDir: 1, moveSteps: 6 };
    }
    if (aiView.x > view.terrain.width - edgeMargin) {
      return { moveDir: -1, moveSteps: 6 };
    }

    const nearestDist = Math.sqrt(nearestDistSq);
    const towardEnemy: -1 | 1 = nearest.x >= aiView.x ? 1 : -1;
    const awayFromEnemy = -towardEnemy as -1 | 1;
    const safeCenterDir: -1 | 1 = aiView.x < view.terrain.width / 2 ? 1 : -1;

    // Melee/ram animals actively charge toward nearest enemy
    if (aiView.tankId === 'rhinoceros' || aiView.tankId === 'crocodile') {
      return {
        moveDir: towardEnemy,
        moveSteps: nearestDist > 90 ? 11 : 6,
      };
    }

    // Wolf actively moves to charge the Wolf Pup summon gauge
    if (aiView.tankId === 'wolf') {
      const dir = (view.turnNumber + slotIndex) % 2 === 0 ? towardEnemy : safeCenterDir;
      return { moveDir: dir, moveSteps: 9 };
    }

    // Aquatic units swim toward enemy X column while staying in water
    if (chassis.spawnDomain === 'water' || chassis.canSurviveWater) {
      return {
        moveDir: nearestDist > 260 ? towardEnemy : safeCenterDir,
        moveSteps: 7,
      };
    }

    // Elephant shifts near enemies to trigger ground tremors
    if (aiView.tankId === 'elephant') {
      return { moveDir: towardEnemy, moveSteps: 6 };
    }

    // General tactical repositioning for other animals
    if (nearestDist > 680) {
      return { moveDir: towardEnemy, moveSteps: 8 };
    }
    if (nearestDist < 200) {
      return { moveDir: awayFromEnemy, moveSteps: 6 };
    }

    const parity = (view.turnNumber + slotIndex) % 3;
    const moveDir: -1 | 1 = parity === 0 ? towardEnemy : parity === 1 ? awayFromEnemy : safeCenterDir;
    return { moveDir, moveSteps: 6 };
  }

  public planShot(
    view: ReadonlyMatchView,
    slotIndex: number,
    tankReg: TankRegistry = this.defaultTankRegistry,
  ): AiShotPlan {
    const aiView = view.combatants.find((c) => c.slotIndex === slotIndex);
    if (!aiView || !aiView.alive) {
      return {
        weaponSlot: 1,
        facing: 1,
        angleDeg: 45,
        power: 50,
      };
    }

    const tankTargets = view.combatants.map((c) => Tank.fromSnapshot(c, tankReg.get(c.tankId).chassis));
    const aiTank = tankTargets.find((t) => t.slotIndex === slotIndex)!;
    const enemies = tankTargets.filter((t) => t.alive && t.team !== aiTank.team);

    if (enemies.length === 0) {
      return {
        weaponSlot: 1,
        facing: aiTank.facing,
        angleDeg: 45,
        power: 50,
      };
    }

    let target = enemies[0]!;
    let bestTargetScore = -Infinity;
    for (const enemy of enemies) {
      const dist = Math.hypot(enemy.x - aiTank.x, enemy.y - aiTank.y);
      const hpScore = (1 - enemy.hp / enemy.maxHp) * 450;
      const distScore = -dist * 0.35;
      const score = hpScore + distScore;
      if (score > bestTargetScore) {
        bestTargetScore = score;
        target = enemy;
      }
    }

    const facing: 1 | -1 = target.x >= aiTank.x ? 1 : -1;
    const targetCenter = target.getCenter();
    const tankModule = tankReg.get(aiTank.tankId);
    const weaponChoices: readonly WeaponSlot[] = aiTank.aiDifficulty === 'easy' ? [1] : [1, 2];

    let bestScore = -Infinity;
    let bestAngle = 45;
    let bestPower = 55;
    let bestWeapon: WeaponSlot = 1;

    const evalShot = (weaponSlot: WeaponSlot, angleDeg: number, power: number): number => {
      const weaponSpec = tankModule.weapons[weaponSlot - 1];
      const aiCenter = aiTank.getCenter();
      const launchedUnderwater = view.terrain.isWaterWorld(aiCenter.x, aiCenter.y);
      const seeds = buildWeaponSeeds({
        turnNumber: view.turnNumber,
        shooterSlotIndex: aiTank.slotIndex,
        tankId: aiTank.tankId,
        tankWindFactor: tankModule.chassis.windFactor,
        barrelPivotOffset: tankModule.chassis.barrelPivotOffset,
        barrelLength: tankModule.chassis.barrelLength,
        shooterX: aiTank.x,
        shooterY: aiTank.y,
        shooterSlopeDeg: aiTank.slopeDeg,
        weapon: weaponSpec,
        power,
        angleDeg,
        facing,
        launchedUnderwater,
        ...(tankModule.chassis.maxLocalAimDeg !== undefined
          ? { maxLocalAimDeg: tankModule.chassis.maxLocalAimDeg }
          : {}),
      });

      const repSeed = seeds[Math.floor(seeds.length / 2)]!;
      const { impact } = simulateProjectileProbe(
        repSeed,
        view.terrain,
        tankTargets,
        view.wind,
        view.suddenDeath,
      );

      if (impact.outOfBounds) {
        return -9999;
      }

      const wideSpread = weaponSpec.sequentialBurst || weaponSpec.spreadAngleDeg >= 5;
      const hitFactor =
        seeds.length <= 1 ? 1 : wideSpread ? 1 + (seeds.length - 1) * 0.46 : 1 + (seeds.length - 1) * 0.62;

      let selfDamage = 0;
      let allyDamage = 0;
      let enemyDamage = 0;
      let tacticalBonus = 0;

      for (const d of impact.damageIntents) {
        const hitTank = tankTargets.find((t) => t.slotIndex === d.targetSlotIndex);
        if (!hitTank) {
          continue;
        }
        const effectiveDmg = d.rawDamage * (hitTank.defenseMode ? 0.4 : 1);
        if (hitTank.slotIndex === aiTank.slotIndex) {
          selfDamage += effectiveDmg * hitFactor;
          continue;
        }
        if (hitTank.team === aiTank.team) {
          allyDamage += effectiveDmg * hitFactor;
          continue;
        }

        const willKill = hitTank.hp - effectiveDmg <= 0;
        enemyDamage += effectiveDmg * hitFactor * (willKill ? 1.5 : 1);
        if (d.delayPenalty) {
          tacticalBonus += d.delayPenalty * 0.45;
        }
        const knockbackMag = Math.hypot(d.knockbackX, d.knockbackY);
        if (knockbackMag >= 18) {
          tacticalBonus += knockbackMag * 0.9;
        }
      }

      if (impact.hazardCreated && enemyDamage > 0) {
        tacticalBonus += impact.hazardCreated.damagePerTurn * 1.4;
      }

      const distToTarget = Math.hypot(impact.x - targetCenter.x, impact.y - targetCenter.y);
      return (
        enemyDamage * 3.0 +
        tacticalBonus -
        selfDamage * 4.0 -
        allyDamage * 3.5 -
        distToTarget * 0.9
      );
    };

    const maxAngleDeg = Math.max(3, tankModule.chassis.maxLocalAimDeg ?? 84);
    const minAngleDeg = Math.min(8, maxAngleDeg);
    const baseAngles = [22, 32, 42, 52, 64, 74] as const;
    const angles = maxAngleDeg > 84 ? [...baseAngles, Math.min(86, maxAngleDeg)] : baseAngles;
    const powers = [6, 14, 24, 36, 48, 60, 74, 88] as const;

    for (const wSlot of weaponChoices) {
      for (const ang of angles) {
        for (const pwr of powers) {
          const score = evalShot(wSlot, ang, pwr);
          if (score > bestScore) {
            bestScore = score;
            bestAngle = ang;
            bestPower = pwr;
            bestWeapon = wSlot;
          }
        }
      }
    }

    for (let da = -6; da <= 6; da += 2) {
      for (let dp = -8; dp <= 8; dp += 2) {
        const ang = Math.max(minAngleDeg, Math.min(maxAngleDeg, bestAngle + da));
        const pwr = Math.max(1, Math.min(100, bestPower + dp));
        const score = evalShot(bestWeapon, ang, pwr);
        if (score > bestScore) {
          bestScore = score;
          bestAngle = ang;
          bestPower = pwr;
        }
      }
    }

    const { angleJitter, powerJitter } = dispersionForDifficulty(aiTank.aiDifficulty);
    const fracA = Math.abs(Math.sin(view.turnNumber * 12.9898 + slotIndex * 78.233) * 43758.5453) % 1;
    const fracP = Math.abs(Math.cos(view.turnNumber * 39.346 + slotIndex * 11.135) * 24634.6345) % 1;
    const randA = fracA * 2 - 1;
    const randP = fracP * 2 - 1;

    return {
      weaponSlot: bestWeapon,
      facing,
      angleDeg: Math.max(minAngleDeg, Math.min(maxAngleDeg, Math.round(bestAngle + randA * angleJitter))),
      power: Math.max(1, Math.min(100, Math.round(bestPower + randP * powerJitter))),
    };
  }
}
