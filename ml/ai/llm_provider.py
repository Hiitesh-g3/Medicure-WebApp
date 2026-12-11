"""LLM provider abstraction. Select with LLM_PROVIDER=gemini (default) or medgemma.

The provider that answers is reported to the UI by name, so the app never claims
Med-Gemma is in use unless it really is.
"""
import os
from abc import ABC, abstractmethod


class LLMError(RuntimeError):
    pass


class LLMProvider(ABC):
    name: str = "base"
    model: str = ""

    @abstractmethod
    def generate(self, system: str, prompt: str, temperature: float = 0.2) -> str:
        """Returns the model's text answer for a system instruction and a user prompt."""


class GeminiProvider(LLMProvider):
    name = "gemini"

    def __init__(self):
        from ai.gemini_client import GeminiClient

        self._client = GeminiClient()
        self.model = self._client.model_name

    def generate(self, system: str, prompt: str, temperature: float = 0.2) -> str:
        text = self._client.generate_response(f"{system}\n\n{prompt}", temperature=temperature)
        if not text:
            raise LLMError("The model returned an empty answer.")
        return text


class MedGemmaProvider(LLMProvider):
    """Runs the user's fine-tuned Med-Gemma weights locally. Needs requirements-medgemma.txt.

    MEDGEMMA_MODEL_PATH is a local directory or a Hugging Face model id.
    Loading is lazy so the default install and image stay small.
    """

    name = "medgemma"

    def __init__(self):
        self.model = os.getenv("MEDGEMMA_MODEL_PATH", "")
        if not self.model:
            raise LLMError("LLM_PROVIDER=medgemma requires MEDGEMMA_MODEL_PATH (local path or HF id).")
        self._pipe = None

    def _load(self):
        if self._pipe is None:
            try:
                import torch
                from transformers import pipeline
            except ImportError as exc:
                raise LLMError("Install requirements-medgemma.txt to use the medgemma provider.") from exc
            self._pipe = pipeline(
                "text-generation",
                model=self.model,
                torch_dtype=torch.bfloat16 if torch.cuda.is_available() else torch.float32,
                device_map="auto" if torch.cuda.is_available() else None,
            )
        return self._pipe

    def generate(self, system: str, prompt: str, temperature: float = 0.2) -> str:
        pipe = self._load()
        messages = [
            {"role": "system", "content": system},
            {"role": "user", "content": prompt},
        ]
        out = pipe(
            messages,
            max_new_tokens=int(os.getenv("MEDGEMMA_MAX_NEW_TOKENS", "512")),
            do_sample=temperature > 0,
            temperature=max(temperature, 0.01),
        )
        reply = out[0]["generated_text"]
        return (reply[-1]["content"] if isinstance(reply, list) else str(reply)).strip()


_provider = None


def get_provider() -> LLMProvider:
    global _provider
    if _provider is None:
        choice = os.getenv("LLM_PROVIDER", "gemini").lower()
        if choice == "gemini":
            _provider = GeminiProvider()
        elif choice == "medgemma":
            _provider = MedGemmaProvider()
        else:
            raise LLMError(f"Unknown LLM_PROVIDER: {choice}")
    return _provider
