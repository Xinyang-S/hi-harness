import type {
  ModelProviderEndpoint,
  ModelProviderPreset,
  ModelMetadata,
} from '@hi-harness/contracts';
import type { InstalledModelCatalog } from '@hi-harness/plugin-sdk';

const chat = (baseUrl: string): ModelProviderEndpoint => ({
  protocol: 'chat-completions',
  baseUrl,
});
const responses = (baseUrl: string): ModelProviderEndpoint => ({ protocol: 'responses', baseUrl });
const anthropic = (
  baseUrl: string,
  authHeader: 'authorization' | 'x-api-key' = 'x-api-key',
): ModelProviderEndpoint => ({ protocol: 'anthropic-messages', baseUrl, authHeader });
const preset = (
  id: string,
  name: string,
  ...endpoints: ModelProviderEndpoint[]
): ModelProviderPreset => ({ id, name, endpoints });

// Keep regions separate. A credential must never be redirected to a different region by protocol negotiation.
export const modelProviderPresets: readonly ModelProviderPreset[] = [
  preset(
    'openai',
    'OpenAI',
    responses('https://api.openai.com/v1'),
    chat('https://api.openai.com/v1'),
  ),
  preset('xai', 'xAI', responses('https://api.x.ai/v1'), chat('https://api.x.ai/v1')),
  preset(
    'meta',
    'Meta Model API',
    responses('https://api.meta.ai/v1'),
    chat('https://api.meta.ai/v1'),
  ),
  preset('mistral', 'Mistral AI', chat('https://api.mistral.ai/v1')),
  preset(
    'groq',
    'Groq',
    responses('https://api.groq.com/openai/v1'),
    chat('https://api.groq.com/openai/v1'),
  ),
  preset('together', 'Together AI', chat('https://api.together.ai/v1')),
  preset('fireworks', 'Fireworks AI', chat('https://api.fireworks.ai/inference/v1')),
  preset(
    'baseten',
    'Baseten',
    chat('https://inference.baseten.co/v1'),
    responses('https://inference.baseten.co/v1'),
    anthropic('https://inference.baseten.co'),
  ),
  preset('deepinfra', 'DeepInfra', chat('https://api.deepinfra.com/v1/openai')),
  preset(
    'ollama-cloud',
    'Ollama Cloud',
    responses('https://ollama.com/v1'),
    chat('https://ollama.com/v1'),
  ),
  preset(
    'deepseek',
    'DeepSeek',
    chat('https://api.deepseek.com'),
    anthropic('https://api.deepseek.com/anthropic', 'authorization'),
  ),
  preset('zhipu-glm', 'Zhipu GLM / Z.AI (china)', chat('https://open.bigmodel.cn/api/paas/v4')),
  preset('zhipu-glm-global', 'Zhipu GLM / Z.AI (global)', chat('https://api.z.ai/api/paas/v4')),
  preset(
    'minimax',
    'MiniMax (china)',
    chat('https://api.minimax.cn/v1'),
    anthropic('https://api.minimax.cn/anthropic', 'authorization'),
  ),
  preset(
    'minimax-global',
    'MiniMax (global)',
    chat('https://api.minimax.io/v1'),
    anthropic('https://api.minimax.io/anthropic', 'authorization'),
  ),
  preset('moonshot', 'Moonshot AI (Kimi) (global)', chat('https://api.moonshot.ai/v1')),
  preset(
    'moonshot-china',
    'Moonshot AI (Kimi) (china)',
    chat('https://api.moonshot.cn/v1'),
    responses('https://api.moonshot.cn/v1'),
  ),
  preset(
    'alibaba-model-studio',
    'Alibaba Cloud Model Studio (Qwen) (beijing)',
    chat('https://dashscope.aliyuncs.com/compatible-mode/v1'),
    responses('https://dashscope.aliyuncs.com/compatible-mode/v1'),
    anthropic('https://dashscope.aliyuncs.com/apps/anthropic', 'authorization'),
  ),
  preset(
    'alibaba-model-studio-singapore',
    'Alibaba Cloud Model Studio (Qwen) (singapore)',
    chat('https://dashscope-intl.aliyuncs.com/compatible-mode/v1'),
  ),
  preset(
    'alibaba-model-studio-us-virginia',
    'Alibaba Cloud Model Studio (Qwen) (us-virginia)',
    chat('https://dashscope-us.aliyuncs.com/compatible-mode/v1'),
  ),
  preset(
    'volcengine-ark',
    'Volcengine Ark / BytePlus (china)',
    chat('https://ark.cn-beijing.volces.com/api/v3'),
    responses('https://ark.cn-beijing.volces.com/api/v3'),
  ),
  preset(
    'volcengine-ark-global',
    'Volcengine Ark / BytePlus (global)',
    chat('https://ark.ap-southeast.bytepluses.com/api/v3'),
  ),
  preset('baidu-qianfan', 'Baidu Qianfan (china)', chat('https://qianfan.baidubce.com/v2')),
  preset('baidu-qianfan-global', 'Baidu Qianfan (global)', chat('https://api.baiduqianfan.ai/v1')),
  preset('stepfun', 'StepFun (china)', chat('https://api.stepfun.com/v1')),
  preset('stepfun-global', 'StepFun (global)', chat('https://api.stepfun.ai/v1')),
  preset('xiaomi-mimo', 'Xiaomi MiMo', chat('https://api.xiaomimimo.com/v1')),
  preset(
    'alibaba-token-plan',
    'Alibaba Cloud Token Plan (beijing)',
    chat('https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'),
    anthropic('https://token-plan.cn-beijing.maas.aliyuncs.com/apps/anthropic', 'authorization'),
  ),
  preset(
    'alibaba-token-plan-singapore',
    'Alibaba Cloud Token Plan (singapore)',
    chat('https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1'),
    anthropic(
      'https://token-plan.ap-southeast-1.maas.aliyuncs.com/apps/anthropic',
      'authorization',
    ),
  ),
  preset(
    'volcengine-coding-plan',
    'Volcengine Ark Coding Plan (china)',
    chat('https://ark.cn-beijing.volces.com/api/coding/v3'),
    responses('https://ark.cn-beijing.volces.com/api/coding/v3'),
    anthropic('https://ark.cn-beijing.volces.com/api/coding', 'authorization'),
  ),
  preset(
    'volcengine-coding-plan-global',
    'Volcengine Ark Coding Plan (global)',
    chat('https://ark.ap-southeast.bytepluses.com/api/coding/v3'),
    responses('https://ark.ap-southeast.bytepluses.com/api/coding/v3'),
    anthropic('https://ark.ap-southeast.bytepluses.com/api/coding', 'authorization'),
  ),
  preset(
    'kimi-coding',
    'Kimi Code (china)',
    anthropic('https://api.kimi.com/coding', 'authorization'),
  ),
  preset(
    'kimi-coding-global',
    'Kimi Code (global)',
    anthropic('https://api.kimi.ai/coding', 'authorization'),
  ),
  preset(
    'baidu-qianfan-token-plan',
    'Baidu Qianfan Token Plan',
    chat('https://qianfan.baidubce.com/v2/tokenplan/personal'),
  ),
  preset(
    'stepfun-step-plan',
    'StepFun Step Plan (china)',
    chat('https://api.stepfun.com/step_plan/v1'),
  ),
  preset(
    'stepfun-step-plan-global',
    'StepFun Step Plan (global)',
    chat('https://api.stepfun.ai/step_plan/v1'),
  ),
  preset(
    'xiaomi-token-plan',
    'Xiaomi Token Plan (china)',
    chat('https://token-plan-cn.xiaomimimo.com/v1'),
  ),
  preset(
    'xiaomi-token-plan-singapore',
    'Xiaomi Token Plan (singapore)',
    chat('https://token-plan-sgp.xiaomimimo.com/v1'),
  ),
  preset(
    'xiaomi-token-plan-europe',
    'Xiaomi Token Plan (europe)',
    chat('https://token-plan-ams.xiaomimimo.com/v1'),
  ),
  preset(
    'openrouter',
    'OpenRouter',
    responses('https://openrouter.ai/api/v1'),
    chat('https://openrouter.ai/api/v1'),
    anthropic('https://openrouter.ai/api', 'authorization'),
  ),
  preset(
    'vercel-ai-gateway',
    'Vercel AI Gateway',
    responses('https://ai-gateway.vercel.sh/codex/v1'),
    chat('https://ai-gateway.vercel.sh/v1'),
    anthropic('https://ai-gateway.vercel.sh'),
  ),
  preset('huggingface', 'Hugging Face', chat('https://router.huggingface.co/v1')),
  preset('anthropic', 'Anthropic', anthropic('https://api.anthropic.com')),
  preset(
    'google',
    'Google Gemini',
    { protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com' },
    chat('https://generativelanguage.googleapis.com/v1beta/openai'),
  ),
  preset(
    'zhipu-coding-plan',
    'GLM Coding Plan (China)',
    chat('https://open.bigmodel.cn/api/coding/paas/v4'),
    anthropic('https://open.bigmodel.cn/api/anthropic', 'authorization'),
  ),
  preset(
    'zai-coding-plan',
    'Z.AI Coding Plan',
    chat('https://api.z.ai/api/coding/paas/v4'),
    anthropic('https://api.z.ai/api/anthropic', 'authorization'),
  ),
  preset(
    'minimax-coding-plan',
    'MiniMax Coding Plan',
    anthropic('https://api.minimax.io/anthropic', 'authorization'),
    chat('https://api.minimax.io/v1'),
  ),
  preset(
    'alibaba-coding-plan',
    'Alibaba Coding Plan',
    chat('https://coding.dashscope.aliyuncs.com/v1'),
    anthropic('https://coding.dashscope.aliyuncs.com/apps/anthropic', 'authorization'),
  ),
  preset('siliconflow', 'SiliconFlow', chat('https://api.siliconflow.cn/v1')),
  preset(
    'ollama',
    'Ollama',
    chat('http://127.0.0.1:11434/v1'),
    responses('http://127.0.0.1:11434/v1'),
  ),
  preset('vllm', 'vLLM', chat('http://127.0.0.1:8000/v1')),
  preset('lm-studio', 'LM Studio', chat('http://127.0.0.1:1234/v1')),
  preset('custom', 'Custom Provider'),
];

export function createModelCatalog(plugins: readonly InstalledModelCatalog[] = []) {
  const presets = new Map(modelProviderPresets.map((p) => [p.id, p]));
  const metadata = new Map<string, ModelMetadata>();
  for (const { pluginId, catalog } of plugins) {
    const owned = new Set<string>();
    for (const p of catalog.presets) {
      if (!p.id.startsWith(pluginId + ':') || presets.has(p.id))
        throw new Error('plugin_catalog_conflict');
      presets.set(p.id, p);
      owned.add(p.id);
    }
    for (const entry of catalog.models ?? []) {
      for (const id of [entry.model, ...(entry.aliases ?? [])]) {
        const key = JSON.stringify([entry.presetId, id]);
        if (!owned.has(entry.presetId) || metadata.has(key))
          throw new Error('plugin_catalog_conflict');
        metadata.set(key, entry.metadata);
      }
    }
  }
  return {
    presets,
    metadata: (presetId: string | undefined, model: string) =>
      metadata.get(JSON.stringify([presetId, model])),
  };
}
