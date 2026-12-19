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
    id: "jordan_university_arabic",
    zh: "约旦大学阿语课堂",
    en: "Jordan University Arabic Lecture",
    ar: "محاضرة الجامعة الأردنية",
    descZh: "专攻现代标准阿语与约旦/黎凡特口音混讲，覆盖课堂用语、语法、历史与宗教核心术语",
    descEn: "Specialized for Jordan University MSA + Jordanian/Levantine lectures with academic & linguistic glossary",
    tone: "formal",
    glossary: [
      { source: "الجامعة الأردنية", target: "约旦大学" },
      { source: "النحو والصرف", target: "语法与词法 (النحو والصرف)" },
      { source: "البلاغة", target: "修辞学 (البلاغة)" },
      { source: "الفقه", target: "伊斯兰法学 (الفقه)" },
      { source: "السند والمتن", target: "传述链与正文 (السند والمتن)" },
      { source: "المنهجية", target: "研究方法论" },
      { source: "المصطلح", target: "专业术语" },
      { source: "السياق", target: "语境/上下文" },
      { source: "الدلالة", target: "语义/涵义" },
      { source: "هسا بدنا نبلش", target: "现在我们开始讲" },
      { source: "عشان هيك", target: "正因为如此" },
      { source: "ركزوا معي", target: "请跟我集中注意力" },
      { source: "الامتحان النصفي", target: "期中考试" },
      { source: "المحاضرة", target: "课堂讲座" },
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
  {
    id: "academic_lecture",
    zh: "学术课堂讲座",
    en: "Academic Lecture",
    ar: "محاضرة أكاديمية",
    descZh: "适配高校听课与学术报告，精准保留研究方法与关键论点",
    descEn: "Tuned for university lectures, seminars & academic terminology",
    tone: "formal",
    glossary: [
      { source: "Hypothesis", target: "假设" },
      { source: "Methodology", target: "研究方法" },
      { source: "Empirical evidence", target: "实证依据" },
      { source: "Peer review", target: "同行评审" },
      { source: "Ablation study", target: "消融实验" },
    ],
  },
  {
    id: "tech_engineering",
    zh: "科技研发架构",
    en: "Tech & Engineering",
    ar: "التقنية والهندسة",
    descZh: "适配 AI、系统架构与工程评审，精准译出延迟/吞吐/微调等术语",
    descEn: "Precision engineering register for AI, systems & architecture reviews",
    tone: "formal",
    glossary: [
      { source: "Latency", target: "延迟" },
      { source: "Throughput", target: "吞吐量" },
      { source: "Inference", target: "推理" },
      { source: "Fine-tuning", target: "微调" },
      { source: "Rate limiting", target: "限流" },
      { source: "Rollback", target: "回滚" },
    ],
  },
  {
    id: "legal_finance",
    zh: "法律金融尽调",
    en: "Legal & Finance",
    ar: "القانون والمالية",
    descZh: "严谨书面风格，锁定尽调、合规、估值与合同核心条款",
    descEn: "Formal legal and financial precision for contracts & due diligence",
    tone: "formal",
    glossary: [
      { source: "Due diligence", target: "尽职调查" },
      { source: "Term sheet", target: "投资意向书" },
      { source: "Indemnification", target: "赔偿条款" },
      { source: "Compliance", target: "合规" },
      { source: "Liquidity", target: "流动性" },
    ],
  },
];

