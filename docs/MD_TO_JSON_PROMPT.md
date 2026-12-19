# Markdown 旅游攻略 → Travel Plan JSON 转换提示词

将下面整段提示词连同你的 Markdown 旅行攻略发给任意大模型，即可一次性生成严格符合 `Travel Plan`（`schemaVersion: "1.0.0"`）的数据文件。保存为 `my-trip.trip.json`（已被 `.gitignore` 忽略，请勿提交到公开仓库），再通过 App 的 **「行程库 → 导入」** 加载即可。

---

## 复制以下提示词

````markdown
你是一位严谨的旅行数据结构化专家。请将我提供的 Markdown 旅行攻略转换为一份严格符合下方 TypeScript `Trip` Schema 的纯 JSON 对象。

### 输出铁律
1. **只输出合法 JSON**（用 ```json ... ``` 包裹），禁止包含注释、尾逗号或 Markdown 解释文字。
2. **`schemaVersion` 必须严格等于 `"1.0.0"`**，所有字段名必须与下方契约逐字一致，禁止改名或臆造未定义字段。
3. **日期与时间格式**：
   - `startDate` / `endDate` / `date` / `checkIn` / `checkOut` 使用 `YYYY-MM-DD`。
   - `time` / `endTime` / `departTime` / `arriveTime` 使用 24 小时制（如 `"08:30"`、`"14:30+1"`）。
   - `createdAt` / `updatedAt` 使用 ISO 8601 UTC 时间戳。
4. **全面提取实用信息**：
   - 每天根据行程强度合理标记 `pace`：`"early"`（早起赶点）、`"relaxed"`（自然醒/悠闲）、`"transit"`（机场/城际交通日）。
   - 把攻略里的风险提示、截止时间、着装/现金提醒提取到 `days[i].alerts`（区分 `critical` / `warning` / `info`）。
   - 为每天提取嵌入式随身物品清单 `days[i].dailyCarry`，按 `verify`（核销必带证件/码）、`wear`（穿搭建议）、`bag`（包内必带）、`optional`（选带）分组，初始 `checked: false`。
   - 把确认过的餐厅设为 `status: "confirmed"`（保留确认码、时间、人数、着装、电话），未预订的备选餐厅放进 `options`。
   - 酒店放入 `vault.hotels`，并用 `days[i].hotelId` 关联每天入住（含最后一天退房早晨）的酒店，供 App「今日全路线预览」一键开启「从当晚酒店出发」；同时附 1–2 条实用的中/英/当地语言 `copyTemplates`（如寄存行李、给司机看地址）。
   - **精准导航词 `mapQuery`**：为每条有物理地点的活动、备选方案、酒店与灵感池条目填写 Google/Apple Maps 可精准检索的 `mapQuery`（推荐英文或当地官方名 + 城市/片区，如 `"Kyoto National Museum, Kyoto"`、`"Fushimi Inari Taisha, Kyoto"`），用于单点跳转与 App **「今日全路线预览」多站点串联导航**。
   - 接机、包车、演出、门票放入 `vault.bookings`，特别提取 `requiredItems`（核销必带物品）和 `contacts`（电话/WhatsApp/邮箱）。
   - 涉及交通类活动（`category: "transport"`）或接送预订（`vault.bookings`）时，可按需填写可选字段 `transportMode`（`flight` / `car` / `bus` / `subway` / `train` / `ferry` / `walk`）以展示精确交通图标。
   - **单时段备选方案（Plan A / Plan B）与雨天自动联动**：当攻略中某一时段出现「Plan A / Plan B」「雨天备选」「或改为……」等互斥方案时，优先将主方案写在活动主体并补充 `planLabel`（如 `"晴天 · 东福寺赏枫"`），将其余方案拆为 `activities[].alternatives[]`（每项含独立 `id`、`label`、`title`、`summary`，以及各自的 `location`、`mapQuery`、`category`、`costNote`、`details`、`links` 等），不要把备选方案堆进 `details` 文本或制造时间重叠的两条活动；`activeAlternativeId` 默认省略（默认选中主方案）。**若该备选是雨天/室内兜底方案，`label` 或 `title` 务必包含 `雨` / `室内` / `防雨` / `博物馆` / `馆`（或 `rain` / `indoor` / `museum`）关键词**，App 天气条在降水概率 ≥ 50% 或雨天时将自动识别并提供「一键切至雨天备选」。
   - **目的地坐标（推荐填写）**：填写目的地城市中心经纬度 `coordinates: { lat, lon, label? }`，用于 App 端 Open-Meteo 离线 16 天天气预报精准定位（省略时 App 也会按 `destination` 自动解析）。
   - **想去清单 / 灵感池（推荐填写）**：攻略中未排入具体日期时间轴的备选景点、美食餐厅库、顺路咖啡馆、买手店或演出可整理进 `wishlist: WishlistItem[]`（含 `category`、`area`、`mapQuery`、`costNote`、`summary`、`note`），方便出行时在 App 内按片区筛选并随时一键排入某一天。
   - **航班字段与登机日可选字段**：`vault.flights[]` 的 `flightNumber` 尽量使用标准 IATA 航司+航班号格式（如 `"NH 847"`、`"JL 123"`），以便 App 一键跳转实时航班动态；`departTime` / `arriveTime` 严格使用 24 小时制（如 `"11:05"`、`"17:00"`）。支持可选填写 `terminal`（出发航站楼）、`arrivalTerminal`（到达航站楼）、`gate`（登机口）、`seat`（座位）、`boardingTime`（登机时间）、`checkInCounter`（值机柜台）、`baggageClaim`（行李转盘）；出发前未知时省略即可，用户可在机场现场一键补填。
   - **增量更新注意**：若是对已有行程 JSON 进行更新，务必保持原有 `id` 与 `createdAt` 不变、将 `updatedAt` 更新为当前 UTC 时间，并保留用户已在手机端上传/勾选的 `vault.documents[].blobKey`、`checked` / `completed` / `activeAlternativeId`、`status === "spent"` 的 `expenses`、`journal` 以及现场补填的航班登机口/座位信息。
   - 为需要离线亮码的凭证（如入境码、离境税码、车票二维码、保单）在 `vault.documents` 中生成占位条目（不填 `blobKey`，由用户自己在手机端上传截图）。
   - 结合目的地语言，在 `guide.phraseCards` 中生成 4–8 张实用大字沟通卡（如饮食忌口、打车去酒店、刷卡/免税询问、紧急求助），给出当地语言 `localText`、读音 `phonetic` 与中文 `translation`。
   - 将攻略里出现的预付费用与预算估算整理进 `currency` 与 `expenses`（`amountInBase` 需按 `ratesFromBase` 准确换算为基准货币）。
5. **所有 `id` 字段在行程内保持唯一**（可使用短语义 ID，如 `d1-act1`、`hotel-1`、`exp-1`）。

### TypeScript Schema 契约（必须严格遵守）

```ts
export type TripStatus = 'upcoming' | 'active' | 'archived';
export type DayPace = 'early' | 'relaxed' | 'transit';
export type AlertLevel = 'info' | 'warning' | 'critical';
export type ActivityCategory = 'transport' | 'sightseeing' | 'activity' | 'hotel' | 'meal' | 'shopping' | 'free' | 'tip';
export type TransportMode = 'flight' | 'car' | 'bus' | 'subway' | 'train' | 'ferry' | 'walk';
export type BookingStatus = 'confirmed' | 'pending' | 'planned' | 'optional' | 'info';
export type DailyCarryGroup = 'verify' | 'wear' | 'bag' | 'optional';
export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export type MealStatus = 'confirmed' | 'pending' | 'recommended' | 'alternative';
export type ExpenseCategory = 'flight' | 'hotel' | 'transport' | 'food' | 'activity' | 'shopping' | 'tips' | 'gear' | 'other';
export type PaymentMethod = 'card' | 'cash' | 'prepaid' | 'points';
export type ExpenseStatus = 'prepaid' | 'spent' | 'planned';

export interface ActivityAlternative {
  id: string; label: string; // 胶囊短名，例如 "雨天备选" / "备选 · 美术馆"
  title: string; location?: string; mapQuery?: string;
  category?: ActivityCategory; transportMode?: TransportMode;
  bookingStatus?: BookingStatus; confirmationCode?: string;
  costNote?: string; summary: string; details?: string[];
  links?: Array<{ label: string; url: string }>;
}

export interface TripCoordinates {
  lat: number; lon: number; label?: string; // 可选：目的地中心坐标（用于离线天气缓存）
}

export interface WishlistItem {
  id: string; title: string; category: ActivityCategory;
  area?: string; location?: string; mapQuery?: string;
  costNote?: string; summary?: string; note?: string;
  links?: Array<{ label: string; url: string }>; createdAt?: string;
}

export interface Trip {
  id: string;
  schemaVersion: '1.0.0';
  title: string;
  subtitle?: string;
  destination: string;
  coordinates?: TripCoordinates; // 可选：目的地坐标（用于离线天气缓存）
  accentColor?: string; // 十六进制主题色，例如 "#C84B31" 或 "#0F766E"
  startDate: string;    // YYYY-MM-DD
  endDate: string;      // YYYY-MM-DD
  timezone: string;     // IANA 时区，例如 "Asia/Tokyo"、"Europe/Paris"
  homeTimezone?: string;
  status: TripStatus;
  isDemo?: boolean;     // 真实个人行程请设为 false 或省略
  createdAt: string;
  updatedAt: string;
  overview?: { strategy?: string; pacingNote?: string; highlights?: string[]; travelersCount?: number };
  currency: {
    baseCurrency: string;      // 如 "USD" 或 "CNY"
    localCurrency: string;     // 如 "JPY" 或 "EUR"
    secondaryCurrency?: string;
    ratesFromBase: Record<string, number>; // 1 baseCurrency 对应的各币种汇率，例如 { USD: 1, JPY: 150, CNY: 7.25 }
    budgetTotal?: number;
    budgetByCategory?: Partial<Record<ExpenseCategory, number>>;
  };
  days: Array<{
    dayNumber: number;
    date: string;
    weekday: string;
    title: string;
    subtitle?: string;
    pace: DayPace;
    departTimeLabel?: string;
    alerts?: Array<{ id: string; level: AlertLevel; title: string; body: string }>;
    activities: Array<{
      id: string; time: string; endTime?: string; title: string; location?: string; mapQuery?: string;
      category: ActivityCategory; transportMode?: TransportMode; // 可选：交通类活动细分图标
      bookingStatus?: BookingStatus; confirmationCode?: string;
      costNote?: string; summary: string; details?: string[]; links?: Array<{ label: string; url: string }>;
      completed?: boolean;
      planLabel?: string; // 可选：存在 alternatives 时主方案胶囊名称（留空默认“主方案”）
      alternatives?: ActivityAlternative[]; // 可选：同时间段互斥备选方案（如雨天 Plan B）
      activeAlternativeId?: string; // 可选：当前激活备选 id（默认省略即选中主方案）
    }>;
    dailyCarry: Array<{ id: string; group: DailyCarryGroup; text: string; note?: string; checked: boolean }>;
    meals: Array<{
      id: string; type: MealType; title: string; status: MealStatus; time?: string; partySize?: number;
      confirmationCode?: string; bookedUnder?: string; address?: string; mapQuery?: string; phone?: string;
      dressCode?: string; priceRange?: string; notes?: string;
      options?: Array<{
        name: string; description: string; mapQuery?: string; priceRange?: string;
        status?: MealStatus; confirmationCode?: string; address?: string; phone?: string;
        dressCode?: string; bookedUnder?: string; partySize?: number; notes?: string;
      }>;
    }>;
    hotelId?: string;
    dayNotes?: string;
  }>;
  checklists: {
    preTrip: Array<{ id: string; title: string; subtitle?: string; items: Array<{ id: string; text: string; note?: string; tag?: string; priority?: 'critical' | 'normal'; checked: boolean }> }>;
    packing: Array<{ id: string; title: string; subtitle?: string; items: Array<{ id: string; text: string; note?: string; tag?: string; priority?: 'critical' | 'normal'; checked: boolean }> }>;
  };
  vault: {
    flights: Array<{ id: string; direction: 'outbound' | 'inbound' | 'connecting'; date: string; airline?: string; flightNumber: string; confirmationCode: string; fromAirport: string; toAirport: string; departTime: string; arriveTime: string; terminal?: string; arrivalTerminal?: string; gate?: string; seat?: string; boardingTime?: string; checkInCounter?: string; baggageClaim?: string; timeDiffNote?: string; notes?: string[] }>;
    hotels: Array<{ id: string; name: string; brandProgram?: string; checkIn: string; checkOut: string; nights: number; address: string; mapQuery?: string; confirmationCode?: string; roomType?: string; loyaltyNumber?: string; status: 'confirmed' | 'pending'; perks?: string[]; warnings?: string[]; copyTemplates?: Array<{ label: string; text: string }>; contactEmail?: string; contactPhone?: string }>;
    bookings: Array<{ id: string; type: 'transfer' | 'tour' | 'ticket' | 'car' | 'other'; transportMode?: TransportMode; /* 可选：接送/交通细分图标 */ title: string; date: string; time?: string; status: BookingStatus; confirmationCode?: string; paidAmount?: string; pickupPoint?: string; instructions?: string[]; requiredItems?: string[]; contacts?: Array<{ label: string; phone?: string; whatsapp?: string; email?: string; url?: string }> }>;
    documents: Array<{ id: string; title: string; category: 'qr' | 'boarding' | 'voucher' | 'insurance' | 'other'; note?: string; mimeType?: string; blobKey?: string; createdAt?: string }>;
  };
  guide: {
    tips: Array<{ id: string; title: string; priority?: 'critical' | 'normal'; points: string[] }>;
    phraseCards: Array<{ id: string; label: string; localText: string; phonetic?: string; translation: string; context?: string; urgent?: boolean }>;
    emergency: {
      insurance?: { provider: string; policyInfo?: string; coveragePeriod?: string; coverageSummary?: string; hotline?: string };
      contacts: Array<{ label: string; number: string; note?: string }>;
    };
  };
  expenses: Array<{
    id: string; date: string; dayNumber?: number; title: string; category: ExpenseCategory;
    amount: number; currency: string; amountInBase: number; paidBy?: string;
    paymentMethod?: PaymentMethod; status: ExpenseStatus; note?: string; createdAt?: string;
  }>;
  journal: Array<{ id: string; date: string; dayNumber?: number; title?: string; content: string; rating?: number; tags?: string[]; createdAt: string }>;
  wishlist?: WishlistItem[]; // 可选：未排期灵感池
}
```

### 以下是我的 Markdown 旅行攻略：

<在这里粘贴你的 Markdown 攻略>
````
