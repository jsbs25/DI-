#!/usr/bin/env python3
"""
ONE CORE — Zero-Cost Open-Weight QLoRA Fine-Tuning Script (Apache-2.0 / MIT Stack)

Usage (on local GPU >= 8GB VRAM or free Google Colab T4):
  pip install -q transformers peft trl bitsandbytes datasets accelerate
  python3 scripts/one_core_qlora_train.py \
    --base-model Qwen/Qwen2.5-3B-Instruct \
    --dataset server_data/one_core_exports/<exportId>_sft_chatml.jsonl \
    --output-dir ./one_core_qlora_adapter

Notes:
  - Strictly for LEGAL OPEN-WEIGHT models (Qwen2.5, Llama-3, Gemma-2, Mistral, etc.).
  - Never attempts to fine-tune closed third-party API models.
  - Exported datasets are pre-scrubbed by ONE CORE (`server/oneCore/loraExporter.ts`).
"""

import argparse
import json
from pathlib import Path


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="ONE CORE Open-Weight QLoRA Trainer")
    parser.add_argument("--base-model", default="Qwen/Qwen2.5-3B-Instruct", help="Hugging Face open-weight model ID")
    parser.add_argument("--dataset", required=True, help="Path to ONE CORE scrubbed ChatML SFT JSONL file")
    parser.add_argument("--output-dir", default="./one_core_qlora_adapter", help="Output LoRA adapter directory")
    parser.add_argument("--epochs", type=int, default=2, help="Training epochs")
    parser.add_argument("--lr", type=float, default=2e-4, help="Learning rate")
    parser.add_argument("--lora-r", type=int, default=16, help="LoRA rank")
    parser.add_argument("--max-seq-len", type=int, default=2048, help="Max sequence length")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    dataset_path = Path(args.dataset)
    if not dataset_path.exists():
        raise FileNotFoundError(f"Dataset file not found: {dataset_path}")

    records = []
    with dataset_path.open("r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            obj = json.loads(line)
            if isinstance(obj.get("messages"), list) and len(obj["messages"]) >= 2:
                records.append({"messages": obj["messages"]})

    if len(records) < 10:
        raise ValueError(f"Need at least 10 scrubbed SFT samples before QLoRA training (found {len(records)}).")

    import torch
    from datasets import Dataset
    from peft import LoraConfig
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig
    from trl import SFTConfig, SFTTrainer

    bnb_config = BitsAndBytesConfig(
        load_in_4bit=True,
        bnb_4bit_quant_type="nf4",
        bnb_4bit_use_double_quant=True,
        bnb_4bit_compute_dtype=torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16,
    )

    tokenizer = AutoTokenizer.from_pretrained(args.base_model, trust_remote_code=False)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    model = AutoModelForCausalLM.from_pretrained(
        args.base_model,
        quantization_config=bnb_config,
        device_map="auto",
        trust_remote_code=False,
    )

    lora_config = LoraConfig(
        r=args.lora_r,
        lora_alpha=args.lora_r * 2,
        lora_dropout=0.05,
        bias="none",
        task_type="CAUSAL_LM",
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj"],
    )

    ds = Dataset.from_list(records)
    training_args = SFTConfig(
        output_dir=args.output_dir,
        num_train_epochs=args.epochs,
        per_device_train_batch_size=2,
        gradient_accumulation_steps=4,
        learning_rate=args.lr,
        logging_steps=10,
        save_strategy="epoch",
        bf16=torch.cuda.is_bf16_supported(),
        fp16=not torch.cuda.is_bf16_supported(),
        max_length=args.max_seq_len,
        report_to="none",
    )

    trainer = SFTTrainer(
        model=model,
        args=training_args,
        train_dataset=ds,
        peft_config=lora_config,
        processing_class=tokenizer,
    )
    trainer.train()
    trainer.save_model(args.output_dir)
    tokenizer.save_pretrained(args.output_dir)
    print(f"ONE CORE QLoRA adapter saved cleanly to {args.output_dir}")


if __name__ == "__main__":
    main()
