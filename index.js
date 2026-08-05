const { Logger, Schema } = require('koishi')
const {
  getImmediatePlanState,
  startImmediateRun,
  startLikeSchedulers,
} = require('./lib')

const name = 'friend-like-scheduler'
const IMMEDIATE_BUTTON_ID = 'friend-like-scheduler:run-now'

const TargetSchema = Schema.object({
  name: Schema.string().default('').description('好友备注名称，会显示在每日任务通知中。'),
  userId: Schema.string().default('').description('要执行每日任务的好友 QQ 号。'),
  likes: Schema.number().default(10).description('每次执行的次数，OneBot 通常允许 1 到 10。'),
  botSelfId: Schema.string().default('').description('可选：指定使用哪个 OneBot 机器人账号执行。'),
  enabled: Schema.boolean().default(true).description('是否启用这一条好友每日任务。'),
})

const Config = Schema.object({
  timezone: Schema.string().default('Asia/Shanghai').description('随机时间计算使用的时区。'),
  windowStart: Schema.string().default('08:00').description('每日随机时间窗口开始，格式为 HH:mm。'),
  windowEnd: Schema.string().default('22:00').description('每日随机时间窗口结束，格式为 HH:mm。'),
  botSelfId: Schema.string().default('').description('默认使用的机器人 selfId，可被单个好友配置覆盖。'),
  notifyUserId: Schema.string().default('').description('每日任务全部完成后，要接收通知的 QQ 号。'),
  notifyBotSelfId: Schema.string().default('').description('可选：指定负责发送每日通知的机器人 selfId。'),
  targets: Schema.array(TargetSchema).default([]).description('参与每日随机任务的好友列表。'),
})

function createLogger(ctx) {
  return ctx.logger ? ctx.logger('friend-like-scheduler') : new Logger('friend-like-scheduler')
}

function extractButtonId(session) {
  return String(
    session?.event?.button?.id
    || session?.event?.button?.value
    || session?.event?.data?.id
    || session?.event?.data?.value
    || session?.button?.id
    || session?.button?.value
    || ''
  ).trim()
}

function apply(ctx, config) {
  const logger = createLogger(ctx)
  const runtimeState = {
    plans: new Map(),
    disposables: [],
    currentPlan: null,
  }

  const triggerImmediateRun = async () => {
    const planState = getImmediatePlanState(runtimeState, config)

    if (!planState || !planState.assignments.length) {
      return '当前没有可执行的好友任务。'
    }

    if (planState.immediateRunPromise) {
      return '当前已有立即执行任务在进行，请稍后再试。'
    }

    void startImmediateRun(ctx, planState, config, { logger }).catch((error) => {
      logger.warn(error)
    })

    return '已开始按顺序执行当前任务。'
  }

  ctx.command('立即点赞', '立即按顺序执行当前好友任务')
    .action(async () => triggerImmediateRun())

  ctx.on('interaction/button', async (session) => {
    if (extractButtonId(session) !== IMMEDIATE_BUTTON_ID) {
      return
    }

    const message = await triggerImmediateRun()
    if (session && typeof session.send === 'function') {
      await session.send(message)
    }
    return message
  })

  ctx.on('ready', () => {
    if (!Array.isArray(config.targets) || !config.targets.length) {
      return
    }

    startLikeSchedulers(ctx, config, {
      logger,
      state: runtimeState,
    })
  })
}

module.exports = {
  name,
  Config,
  apply,
  IMMEDIATE_BUTTON_ID,
}
