// 사진 상세에 R2가 필요한 D1 상태인지 판정한다. 배포 가드(scripts/deploy.ts)와 Worker의 합성 점검(worker/synthetic-check.ts)이 같은 규칙을 쓴다.
// R2 쓰기 모드이거나, 한 번이라도 R2 쓰기를 켠 적이 있거나(write_generation), R2 객체를 가리키는 사진이 남아 있으면 R2가 필요하다.
export const PHOTO_STORAGE_STATE_SQL = `select r2_writes, write_generation,
  exists(select 1 from photos where detail_key is not null) as has_references
  from photo_storage where singleton = 1`;

// 값이 기대한 모양이 아니면 null(판정 불가)을 돌려준다.
export function photoR2Required(row: unknown): boolean | null {
  if (typeof row !== "object" || row === null) return null;
  const { r2_writes, write_generation, has_references } = row as Record<string, unknown>;
  if ((r2_writes !== 0 && r2_writes !== 1) || (has_references !== 0 && has_references !== 1) ||
      typeof write_generation !== "number" || !Number.isSafeInteger(write_generation) || write_generation < 0) {
    return null;
  }
  return r2_writes === 1 || write_generation > 0 || has_references === 1;
}
