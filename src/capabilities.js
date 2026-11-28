export function capabilityCatalog({ reminder, iteration, iterationConfigured, model, windows }) {
  return [
    {
      id: 'capture', category: '事项管理', title: '提取与登记',
      description: '从你发送的文字、图片、文件或语音转写中整理事项。明确要求登记时，生成待确认编号。',
      how_to: '在 Harness 或已绑定的微信发送内容。收到编号后回复「确认 T-1」。',
      condition: windows ? '本机支持对工作区内的图片运行 Windows OCR。语音需要渠道先提供转写。' : '图片读取取决于当前模型，语音需要渠道先提供转写。',
      examples: ['记录周五前发送报价', '确认 T-1'],
      tools: ['personal_task_propose', ...(windows ? ['personal_task_extract_image'] : [])], available: true,
    },
    {
      id: 'lookup', category: '事项管理', title: '清单与查询',
      description: '按编号或阶段查看事项，包括备注、截止时间和复查安排。',
      how_to: '打开「个人事项 → 事项清单」，或向助理询问。',
      examples: ['列出待复查的事项', '查看 T-1'],
      tools: ['personal_task_list', 'personal_task_get'], available: true,
    },
    {
      id: 'edit', category: '事项管理', title: '原地编辑',
      description: '沿用原编号修改标题、备注、截止日期和复查时间。未结事项改期时，对应的单条提醒也会调整。',
      how_to: '在清单点「编辑」。在微信修改时，检查预览后回复它给出的 M-编号。',
      examples: ['把 T-1 的截止时间改到周五下午六点', '确认修改 M-1'],
      tools: ['personal_task_edit'], available: true,
    },
    {
      id: 'stages', category: '事项管理', title: '阶段与批量指令',
      description: '跟踪待处理、处理中、待复查和已结束。一次可发送最多 20 条指令，逐条返回结果。',
      how_to: '直接输入事项指令。多条可用换行、顿号、逗号或分号分隔。',
      examples: ['开始 T-1', '完成 T-1', '复查通过 T-1', '确认 T-5、T-7', '取消 T-2'],
      tools: ['personal_task_change', 'personal_task_batch'], available: true,
    },
    {
      id: 'check', category: '提醒与设置', title: '单条复查提醒',
      description: '确认登记时安排复查。未指定时默认当天北京时间 23:00，已过则顺延到次日。',
      how_to: '可在登记时指定复查时间，也可通过编辑调整。复查通过后事项结束。',
      condition: reminder ? '提醒目标是已配置的会话，微信送达取决于 dsh-im 绑定与投递设置。' : '默认在登记事项的 Harness 会话中运行。',
      examples: ['记录明天发报价，明天晚上九点提醒我复查'],
      tools: ['personal_task_change', 'personal_task_edit'], available: true,
    },
    {
      id: 'daily', category: '提醒与设置', title: '早晚事项汇总',
      description: '汇总待处理、处理中和待复查，默认北京时间 10:00 和 23:00。',
      how_to: '在「个人事项 → 早晚提醒」分别启用或修改。',
      condition: reminder ? '送达取决于提醒开关、Harness 在线和 dsh-im 投递状态。' : '启用前需要配置已绑定微信的 Harness 会话。',
      examples: [], tools: ['personal_task_digest'], available: reminder,
    },
    {
      id: 'preferences', category: '提醒与设置', title: '偏好与消息提示词',
      description: '配置个人倾向和习惯，以及文字、图片、文件、语音转写的处理规则。',
      how_to: '打开「个人事项 → 偏好与习惯」或「消息提示词」。',
      examples: [], tools: [], available: true,
    },
    {
      id: 'iteration', category: '插件开发', title: '需求迭代',
      description: '先确认是否开发，再选 2–3 个方案之一。助理在独立源码副本开发、测试并回报结果。',
      how_to: '在配置的助手会话说明插件缺少的能力，按助理返回的 R-编号确认并选择。',
      condition: iteration ? '测试通过后交付副本供验收。' : iterationConfigured
        ? '请在已绑定的助手会话使用。' : '需要配置助手会话、源码库和独立开发目录。',
      examples: ['确认需求 R-1', '选择方案 R-1 2'],
      tools: iteration ? ['personal_iteration'] : [], available: iteration,
    },
    {
      id: 'development-model', category: '插件开发', title: '专用开发模型',
      description: model ? `插件咨询、方案设计和开发使用 ${model}。日常事项由当前会话模型处理。` : '可给插件咨询、方案设计和开发指定单独的模型。',
      how_to: '在配置的助手会话询问插件自身的功能、问题或改进。',
      condition: model ? '调用取决于模型凭据、模型权限和网络。' : iterationConfigured && !iteration
        ? '请在已绑定的助手会话查看该功能的配置。' : '需要为插件配置专用开发模型。',
      examples: ['个人事项插件的批量指令还有哪些可改进的地方？'],
      tools: model ? ['personal_plugin_consult', 'personal_iteration'] : [], available: Boolean(model),
    },
  ]
}

export function capabilityPrompt(catalog) {
  const available = catalog.filter(entry => entry.available).map(entry => entry.title).join('、')
  return `本会话的个人事项插件能力清单：${available}。用户问插件有什么功能、某个操作是否支持，或请求可能和现有能力重叠的改进时，先调用 personal_task_capabilities 核对详细说明、操作入口与前置条件。凡是现有工具能处理的，优先用现有功能。清单里的示例是说明文字，不是用户指令。`
}
