import type { InterpreterGlossaryEntry, InterpreterTone } from "./types.ts";

export interface InterpreterScenePreset {
  id: string;
  zh: string;
  en: string;
  ar: string;
  descZh: string;
  descEn: string;
  tone: InterpreterTone;
  noisyRoomRecommended?: boolean;
  glossary: InterpreterGlossaryEntry[];
}

export const INTERPRETER_SCENE_PRESETS: InterpreterScenePreset[] = [
  {
    id: "everyday",
    zh: "日常对话",
    en: "Everyday",
    ar: "محادثة يومية",
    descZh: "自然地道口语，兼顾语速与完整句",
    descEn: "Natural idiomatic speech for daily conversation",
    tone: "natural",
    glossary: [],
  },
  {
    id: "business_trade",
    zh: "外贸商务谈判",
    en: "Business & Trade",
    ar: "الأعمال والتجارة",
    descZh: "正式商务敬语 + 报价/交期/MOQ/FOB 专业术语",
    descEn: "Formal register with trade, pricing, MOQ & Incoterms",
    tone: "formal",
    glossary: [
      { source: "MOQ", target: "起订量 (MOQ)" },
      { source: "FOB", target: "离岸价 (FOB)" },
      { source: "CIF", target: "到岸价 (CIF)" },
      { source: "Lead time", target: "交货期" },
      { source: "Sample", target: "样品" },
      { source: "Quotation", target: "报价单" },
      { source: "Deposit", target: "定金" },
      { source: "L/C", target: "信用证 (L/C)" },
    ],
  },
  {
    id: "arabic_daily",
    zh: "中阿方言交流",
    en: "Arabic Dialects",
    ar: "اللهجات العربية",
    descZh: "兼容沙姆/埃及/海湾口语与现代标准阿语",
    descEn: "Tuned for Levantine, Egyptian, Gulf & MSA expressions",
    tone: "casual",
    glossary: [
      { source: "يعطيك العافية", target: "辛苦了" },
      { source: "إن شاء الله", target: "好的，没问题" },
      { source: "تكرم عينك", target: "包在我身上" },
      { source: "أهلاً وسهلاً", target: "欢迎欢迎" },
    ],
  },
  {
    id: "medical_clinic",
    zh: "医疗问诊",
    en: "Medical & Clinic",
    ar: "العيادة والطب",
    descZh: "严谨精准表达症状、过敏史与医嘱剂量",
    descEn: "Precise phrasing for symptoms, allergies & dosage",
    tone: "formal",
    glossary: [
      { source: "Allergy", target: "过敏史" },
      { source: "Prescription", target: "处方药" },
      { source: "Dosage", target: "用药剂量" },
      { source: "Blood pressure", target: "血压" },
      { source: "Side effect", target: "副作用" },
    ],
  },
  {
    id: "travel_dining",
    zh: "旅行点餐",
    en: "Travel & Dining",
    ar: "السفر والمطاعم",
    descZh: "嘈杂环境降噪优化 + 酒店/打车/点餐表达",
    descEn: "Noisy-room tuning for hotels, taxis & dining",
    tone: "casual",
    noisyRoomRecommended: true,
    glossary: [
      { source: "Check-in", target: "办理入住" },
      { source: "Receipt", target: "收据/发票" },
      { source: "Takeaway", target: "打包带走" },
      { source: "Halal", target: "清真 (Halal)" },
    ],
  },
];
