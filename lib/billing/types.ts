export type PlanId = "free" | "forge" | "studio";
export type PackId = "pack_5k" | "pack_25k";
export type OfferId = Exclude<PlanId, "free"> | PackId;

export type Plan = {
  id: PlanId;
  name: string;
  priceMonthly: number;
  sparks: number;
  perks: string[];
};

export type Pack = {
  id: PackId;
  name: string;
  sparks: number;
  price: number;
};

export type UsageSummary = {
  plan: PlanId;
  used: number;
  allowance: number;
  granted: number;
  purchased: number;
  reserved: number;
  resetsAt: string;
  cancelsAtPeriodEnd: boolean;
  byGame: { gameId: string; title: string; sparks: number }[];
};

export type PaymentRow = {
  id: string;
  description: string;
  amount: number;
  currency: string;
  sparks: number;
  status: "paid" | "refunded";
  createdAt: string;
};
