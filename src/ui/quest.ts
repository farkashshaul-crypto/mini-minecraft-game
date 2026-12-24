import type { ItemId } from '../types.ts';
import { getPickaxeTier } from '../data/items.ts';

export interface QuestContext {
  inv: Partial<Record<ItemId, number>>;
  hasPlacedTable: boolean;
  hasFurnaceAccess: boolean;
}

export interface QuestState {
  step: number;
  total: number;
  title: string;
  why: string;
  done: boolean;
}

export function computeQuest(ctx: QuestContext): QuestState {
  const { inv, hasPlacedTable, hasFurnaceAccess } = ctx;
  const logs = inv.log ?? 0;
  const planks = inv.planks ?? 0;
  const tables = inv.table ?? 0;
  const ironIngots = inv.iron_ingot ?? 0;
  const pickTier = getPickaxeTier(inv);
  const total = 7;

  if (pickTier >= 3 || (hasFurnaceAccess && ironIngots > 0 && (inv.lantern ?? 0) >= 4)) {
    return {
      step: 7,
      total,
      title: 'האי שלכם — חצבו, בנו והדליקו פנסים',
      why: 'כל כלי העבודה פתוחים: דלתות, זכוכית, מכוש ברזל ותאורה חמה',
      done: true,
    };
  }

  if (pickTier >= 2 && hasFurnaceAccess) {
    return {
      step: 7,
      total,
      title: 'חצבו עפרת ברזל ופחם והתיכו בתנור',
      why: 'כדי להכין מטיל ברזל למכוש ברזל חזק',
      done: false,
    };
  }

  if (pickTier >= 2 && !hasFurnaceAccess) {
    return {
      step: 6,
      total,
      title: 'אספו 8 אבן וצרו «תנור» בשולחן היצירה',
      why: 'כדי להתיך עפרת ברזל למטיל וחול לזכוכית',
      done: false,
    };
  }

  if (pickTier === 1 && hasPlacedTable) {
    return {
      step: 6,
      total,
      title: 'חצבו אבן וצרו «מכוש אבן» (3 אבן + 2 מקלות)',
      why: 'כדי לחצוב עפרת ברזל ולהכין תנור',
      done: false,
    };
  }

  if (tables >= 1 && !hasPlacedTable) {
    return {
      step: 4,
      total,
      title: 'הניחו את שולחן היצירה על פני האי',
      why: 'כדי לפתוח שולחן יצירה 3×3 ליצירת מכושים ותנור',
      done: false,
    };
  }

  if (hasPlacedTable && pickTier < 1) {
    return {
      step: 5,
      total,
      title: 'הקישו על שולחן היצירה וצרו «מכוש עץ»',
      why: 'נדרש לחציבת אבן ופחם מהגבעה הסלעית',
      done: false,
    };
  }

  if (planks >= 4) {
    return {
      step: 3,
      total,
      title: 'צרו «שולחן יצירה» מ-4 קרשי אלון',
      why: 'פותח רשת 3×3 ליצירת כלי עבודה ותנור',
      done: false,
    };
  }

  if (logs >= 1) {
    return {
      step: 2,
      total,
      title: 'פתחו «יצירה 2×2» והפכו גזע ל-4 קרשים',
      why: 'מ-4 קרשי אלון בונים שולחן יצירה',
      done: false,
    };
  }

  return {
    step: 1,
    total,
    title: 'חצבו גזע אלון מהעץ באי',
    why: 'כדי להכין קרשי עץ ראשונים ולבנות שולחן יצירה',
    done: false,
  };
}

export interface QuestBarController {
  update: (ctx: QuestContext) => QuestState;
  pulse: () => void;
}

export function createQuestBar(): QuestBarController {
  const bar = document.getElementById('quest-bar') as HTMLDivElement;
  const stepEl = document.getElementById('quest-step') as HTMLSpanElement;
  const titleEl = document.getElementById('quest-title') as HTMLSpanElement;
  const whyEl = document.getElementById('quest-why') as HTMLSpanElement;

  let pulseTimer: number | null = null;

  const update = (ctx: QuestContext): QuestState => {
    const st = computeQuest(ctx);
    stepEl.textContent = st.done ? 'הושלם ✓' : `שלב ${st.step}/${st.total}`;
    titleEl.textContent = st.title;
    whyEl.textContent = st.why;
    bar.classList.toggle('done', st.done);
    bar.dataset.step = String(st.step);
    return st;
  };

  const pulse = () => {
    bar.classList.remove('quest-pulse');
    void bar.offsetWidth;
    bar.classList.add('quest-pulse');
    if (pulseTimer !== null) window.clearTimeout(pulseTimer);
    pulseTimer = window.setTimeout(() => bar.classList.remove('quest-pulse'), 1100);
  };

  return { update, pulse };
}
