const DAY_MS = 24 * 60 * 60 * 1000
const PREVIEW_CLOCK_TIME = '23:00'
const IMMEDIATE_DELAY_MIN_MS = 30 * 1000
const IMMEDIATE_DELAY_MAX_MS = 60 * 1000

function clampLikeTimes(value) {
  const numeric = Math.round(Number(value))
  if (!Number.isFinite(numeric)) return 1
  return Math.max(1, Math.min(10, numeric))
}

function parseClockTime(value) {
  const matched = String(value || '').match(/^([01]\d|2[0-3]):([0-5]\d)$/)
  if (!matched) {
    throw new Error(`invalid schedule time: ${value}`)
  }

  return {
    hour: Number(matched[1]),
    minute: Number(matched[2]),
  }
}

function formatClockTime(totalMinutes) {
  const hour = Math.floor(totalMinutes / 60)
  const minute = totalMinutes % 60
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function getZonedParts(date, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })

  const parts = formatter.formatToParts(date)
  const mapped = Object.create(null)
  for (const part of parts) {
    mapped[part.type] = part.value
  }

  return {
    year: Number(mapped.year),
    month: Number(mapped.month),
    day: Number(mapped.day),
    hour: Number(mapped.hour),
    minute: Number(mapped.minute),
    second: Number(mapped.second),
  }
}

function getDateKey(date, timeZone = 'Asia/Shanghai') {
  const parts = getZonedParts(date, timeZone)
  return [
    String(parts.year).padStart(4, '0'),
    String(parts.month).padStart(2, '0'),
    String(parts.day).padStart(2, '0'),
  ].join('-')
}

function getMinutesOfDay(parts) {
  return parts.hour * 60 + parts.minute
}

function getTimeZoneOffsetMs(date, timeZone) {
  const parts = getZonedParts(date, timeZone)
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  )
  return asUtc - date.getTime()
}

function zonedDateTimeToDate(parts, timeZone) {
  const utcGuess = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second || 0
  )
  const guessDate = new Date(utcGuess)
  const offset = getTimeZoneOffsetMs(guessDate, timeZone)
  return new Date(utcGuess - offset)
}

function getTomorrowParts(parts, timeZone) {
  const noonToday = zonedDateTimeToDate({
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: 12,
    minute: 0,
    second: 0,
  }, timeZone)

  return getZonedParts(new Date(noonToday.getTime() + DAY_MS), timeZone)
}

function getNextScheduleDate(time, timeZone = 'Asia/Shanghai', now = new Date()) {
  const clock = parseClockTime(time)
  const zonedNow = getZonedParts(now, timeZone)

  let nextDate = zonedDateTimeToDate({
    year: zonedNow.year,
    month: zonedNow.month,
    day: zonedNow.day,
    hour: clock.hour,
    minute: clock.minute,
    second: 0,
  }, timeZone)

  if (nextDate.getTime() <= now.getTime()) {
    const tomorrow = getTomorrowParts(zonedNow, timeZone)
    nextDate = zonedDateTimeToDate({
      year: tomorrow.year,
      month: tomorrow.month,
      day: tomorrow.day,
      hour: clock.hour,
      minute: clock.minute,
      second: 0,
    }, timeZone)
  }

  return nextDate
}

function getNextScheduleDelay(time, timeZone = 'Asia/Shanghai', now = new Date()) {
  const nextDate = getNextScheduleDate(time, timeZone, now)
  return Math.max(0, nextDate.getTime() - now.getTime())
}

function hasSendLike(bot) {
  return !!(bot && bot.internal && typeof bot.internal.sendLike === 'function')
}

function resolveLikeBot(bots, target = {}, config = {}) {
  const botList = Array.isArray(bots) ? bots : []
  const preferredSelfId = String(target.botSelfId || config.botSelfId || '').trim()

  if (preferredSelfId) {
    const matched = botList.find((bot) => hasSendLike(bot) && String(bot.selfId) === preferredSelfId)
    if (!matched) {
      throw new Error(`bot not found or sendLike unsupported: ${preferredSelfId}`)
    }
    return matched
  }

  const fallback = botList.find(hasSendLike)
  if (!fallback) {
    throw new Error('no bot with sendLike capability is available')
  }

  return fallback
}

async function executeLikeTarget(bots, target = {}, config = {}) {
  const bot = resolveLikeBot(bots, target, config)
  const userId = String(target.userId || '').trim()
  if (!userId) {
    throw new Error('target userId is required')
  }

  const likes = clampLikeTimes(target.likes ?? config.defaultLikes ?? 10)
  await bot.internal.sendLike(userId, likes)

  return {
    botSelfId: String(bot.selfId || ''),
    userId,
    likes,
  }
}

function createSilentLogger() {
  return {
    info() {},
    warn() {},
  }
}

function getEnabledTargets(config = {}) {
  return (Array.isArray(config.targets) ? config.targets : [])
    .filter((target) => target && target.enabled !== false && String(target.userId || '').trim())
}

function getWindowBounds(config = {}) {
  const startClock = parseClockTime(config.windowStart || '08:00')
  const endClock = parseClockTime(config.windowEnd || '22:00')
  const startMinutes = startClock.hour * 60 + startClock.minute
  const endMinutes = endClock.hour * 60 + endClock.minute

  if (endMinutes < startMinutes) {
    throw new Error('windowEnd must be later than or equal to windowStart')
  }

  return { startMinutes, endMinutes }
}

function pickUniqueMinute(usedMinutes, startMinutes, endMinutes, random = Math.random, options = {}) {
  const availableCount = endMinutes - startMinutes + 1
  if (usedMinutes.size >= availableCount) {
    throw new Error('not enough unique minute slots for all targets')
  }

  const blockedMinutes = options.blockedMinutes instanceof Set ? options.blockedMinutes : new Set()

  for (let attempt = 0; attempt < availableCount; attempt += 1) {
    const value = Math.max(0, Math.min(0.999999999, Number(random())))
    const minute = startMinutes + Math.floor(value * availableCount)
    if (usedMinutes.has(minute) || blockedMinutes.has(minute)) {
      continue
    }

    usedMinutes.add(minute)
    return minute
  }

  for (let offset = 0; offset < availableCount; offset += 1) {
    const minute = startMinutes + offset
    if (usedMinutes.has(minute) || blockedMinutes.has(minute)) {
      continue
    }

    usedMinutes.add(minute)
    return minute
  }

  for (let offset = 0; offset < availableCount; offset += 1) {
    const minute = startMinutes + offset
    if (usedMinutes.has(minute)) {
      continue
    }

    usedMinutes.add(minute)
    return minute
  }

  throw new Error('not enough unique minute slots for all targets')
}

function getPlanWindow(config = {}, enabledTargets = [], now = new Date()) {
  const timeZone = config.timezone || 'Asia/Shanghai'
  const { startMinutes, endMinutes } = getWindowBounds(config)
  const zonedNow = getZonedParts(now, timeZone)
  const dateKeyToday = getDateKey(now, timeZone)
  const nowMinutes = getMinutesOfDay(zonedNow)
  const earliestToday = Math.max(startMinutes, nowMinutes + 1)
  const remainingToday = endMinutes - earliestToday + 1

  if (remainingToday >= enabledTargets.length) {
    return {
      dateKey: dateKeyToday,
      year: zonedNow.year,
      month: zonedNow.month,
      day: zonedNow.day,
      startMinutes: earliestToday,
      endMinutes,
    }
  }

  const tomorrow = getTomorrowParts(zonedNow, timeZone)
  return {
    dateKey: [
      String(tomorrow.year).padStart(4, '0'),
      String(tomorrow.month).padStart(2, '0'),
      String(tomorrow.day).padStart(2, '0'),
    ].join('-'),
    year: tomorrow.year,
    month: tomorrow.month,
    day: tomorrow.day,
    startMinutes,
    endMinutes,
  }
}

function buildPreviousAssignmentMinuteMap(previousAssignments = []) {
  const minuteMap = new Map()

  for (const assignment of Array.isArray(previousAssignments) ? previousAssignments : []) {
    const userId = String(assignment && assignment.userId || '').trim()
    const time = String(assignment && assignment.time || '').trim()
    if (!userId || !time) continue

    try {
      const clock = parseClockTime(time)
      minuteMap.set(userId, clock.hour * 60 + clock.minute)
    } catch {}
  }

  return minuteMap
}

function createDailyAssignments(config = {}, options = {}) {
  const enabledTargets = getEnabledTargets(config)

  if (!enabledTargets.length) {
    return []
  }

  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now())
  const random = typeof options.random === 'function' ? options.random : Math.random
  const timeZone = config.timezone || 'Asia/Shanghai'
  const window = getPlanWindow(config, enabledTargets, now)
  const usedMinutes = new Set()
  const previousMinuteMap = buildPreviousAssignmentMinuteMap(options.previousAssignments)

  const assignments = enabledTargets.map((target) => {
    const userId = String(target.userId || '').trim()
    const blockedMinutes = new Set()
    if (previousMinuteMap.has(userId)) {
      blockedMinutes.add(previousMinuteMap.get(userId))
    }

    const minuteOfDay = pickUniqueMinute(
      usedMinutes,
      window.startMinutes,
      window.endMinutes,
      random,
      { blockedMinutes }
    )
    const scheduledAt = zonedDateTimeToDate({
      year: window.year,
      month: window.month,
      day: window.day,
      hour: Math.floor(minuteOfDay / 60),
      minute: minuteOfDay % 60,
      second: 0,
    }, timeZone)

    return {
      key: `${userId}::${formatClockTime(minuteOfDay)}::${window.dateKey}`,
      dateKey: window.dateKey,
      name: String(target.name || target.userId || '').trim(),
      userId,
      likes: clampLikeTimes(target.likes ?? config.defaultLikes ?? 10),
      botSelfId: String(target.botSelfId || '').trim(),
      time: formatClockTime(minuteOfDay),
      scheduledAt,
    }
  })

  return assignments.sort((left, right) => left.scheduledAt.getTime() - right.scheduledAt.getTime())
}

function getAssignmentKey(assignment = {}) {
  return assignment.key || `${assignment.userId || ''}::${assignment.time || ''}::${assignment.dateKey || ''}`
}

function getOrderedAssignments(input) {
  const source = Array.isArray(input)
    ? input
    : Array.isArray(input && input.assignments)
      ? input.assignments
      : []

  return [...source].sort((left, right) => {
    const leftTime = String(left.time || '')
    const rightTime = String(right.time || '')
    return leftTime.localeCompare(rightTime) || String(left.userId || '').localeCompare(String(right.userId || ''))
  })
}

function buildAssignmentLines(assignments) {
  return assignments.map((assignment) => {
    const label = String(assignment.name || assignment.userId || 'unknown')
    return `${label} ${assignment.time || '--:--'}`
  })
}

function buildCompletionMessage(state = {}) {
  const assignments = getOrderedAssignments(state)
  const lines = buildAssignmentLines(assignments)

  return [
    '琪亚娜已完成您的每日任务！',
    `今日进度：${state.completedCount || 0}/${state.totalCount || assignments.length}`,
    '今日安排：',
    ...lines,
  ].join('\n')
}

function buildPreviewMessage(state = {}) {
  const assignments = getOrderedAssignments(state)
  const lines = buildAssignmentLines(assignments)

  return [
    '舰长 这是明天的任务 快看看',
    `日期：${state.dateKey || '--'}`,
    `明日总数：${state.totalCount || assignments.length}`,
    '明日安排：',
    ...lines,
  ].join('\n')
}

async function sendPrivateNotification(bots, content, config = {}) {
  const notifyUserId = String(config.notifyUserId || '').trim()
  if (!notifyUserId) return false

  const bot = resolveLikeBot(bots, { botSelfId: config.notifyBotSelfId || config.botSelfId }, config)

  if (typeof bot.sendPrivateMessage === 'function') {
    await bot.sendPrivateMessage(notifyUserId, content)
    return true
  }

  if (bot.internal && typeof bot.internal.sendPrivateMsg === 'function') {
    await bot.internal.sendPrivateMsg(notifyUserId, content)
    return true
  }

  throw new Error('no supported private message method is available for notification')
}

async function sendCompletionMessage(bots, state = {}, config = {}) {
  return sendPrivateNotification(bots, buildCompletionMessage(state), config)
}

async function sendPreviewMessage(bots, state = {}, config = {}) {
  return sendPrivateNotification(bots, buildPreviewMessage(state), config)
}

function createPlanState(assignments = []) {
  const orderedAssignments = getOrderedAssignments(assignments)

  return {
    dateKey: orderedAssignments[0] ? orderedAssignments[0].dateKey : '',
    assignments: orderedAssignments,
    totalCount: orderedAssignments.length,
    completedCount: 0,
    completedKeys: new Set(),
    completionSent: false,
    previewSent: false,
    disposables: [],
    timerDisposables: new Map(),
    scheduled: false,
    immediateRunPromise: null,
  }
}

function normalizeRuntimeState(runtimeState = {}) {
  if (!(runtimeState.plans instanceof Map)) {
    runtimeState.plans = new Map()
  }

  if (!Array.isArray(runtimeState.disposables)) {
    runtimeState.disposables = []
  }

  return runtimeState
}

function pruneOldPlans(runtimeState, activeDateKey) {
  if (!runtimeState || !(runtimeState.plans instanceof Map) || !activeDateKey) {
    return
  }

  for (const key of runtimeState.plans.keys()) {
    if (String(key) < String(activeDateKey)) {
      runtimeState.plans.delete(key)
    }
  }
}

function getLatestPlanBefore(plans, dateKey) {
  if (!(plans instanceof Map) || !dateKey) {
    return null
  }

  let latestKey = ''
  let latestPlan = null

  for (const [key, planState] of plans.entries()) {
    const currentKey = String(key)
    if (currentKey >= String(dateKey)) {
      continue
    }

    if (!latestPlan || currentKey > latestKey) {
      latestKey = currentKey
      latestPlan = planState
    }
  }

  return latestPlan
}

function getOrCreatePlanState(runtimeState = {}, config = {}, options = {}) {
  const normalizedState = normalizeRuntimeState(runtimeState)
  const assignments = createDailyAssignments(config, options)
  if (!assignments.length) {
    return null
  }

  const dateKey = assignments[0].dateKey
  let planState = normalizedState.plans.get(dateKey)

  if (!planState) {
    const previousPlan = getLatestPlanBefore(normalizedState.plans, dateKey)
    const planAssignments = previousPlan
      ? createDailyAssignments(config, {
        ...options,
        previousAssignments: previousPlan.assignments,
      })
      : assignments

    planState = createPlanState(planAssignments)
    normalizedState.plans.set(dateKey, planState)
  }

  pruneOldPlans(normalizedState, dateKey)
  normalizedState.currentPlan = planState
  return planState
}

function getImmediatePlanState(runtimeState = {}, config = {}, options = {}) {
  const normalizedState = normalizeRuntimeState(runtimeState)
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now())
  const timeZone = config.timezone || 'Asia/Shanghai'
  const todayKey = getDateKey(now, timeZone)

  if (normalizedState.plans.has(todayKey)) {
    const todayState = normalizedState.plans.get(todayKey)
    normalizedState.currentPlan = todayState
    return todayState
  }

  if (normalizedState.currentPlan && normalizedState.currentPlan.dateKey === todayKey) {
    return normalizedState.currentPlan
  }

  return getOrCreatePlanState(normalizedState, config, {
    now,
    random: options.random,
  })
}

function markAssignmentCompleted(state, assignment) {
  if (!state) return false

  if (!(state.completedKeys instanceof Set)) {
    state.completedKeys = new Set()
  }

  const assignmentKey = getAssignmentKey(assignment)
  if (state.completedKeys.has(assignmentKey)) {
    return false
  }

  state.completedKeys.add(assignmentKey)
  state.completedCount = state.completedKeys.size

  if (state.timerDisposables instanceof Map && state.timerDisposables.has(assignmentKey)) {
    const dispose = state.timerDisposables.get(assignmentKey)
    state.timerDisposables.delete(assignmentKey)
    if (typeof dispose === 'function') {
      dispose()
    }
  }

  return true
}

async function maybeSendCompletionNotice(ctx, state, config, logger) {
  if (!state || state.completionSent || !state.totalCount || state.completedCount < state.totalCount) {
    return false
  }

  await sendCompletionMessage(ctx.bots, state, config)
  state.completionSent = true
  logger.info(`completion notice sent for ${state.dateKey}`)
  return true
}

async function executePlannedAssignment(ctx, state, assignment, config, options = {}) {
  const logger = options.logger || createSilentLogger()
  const assignmentKey = getAssignmentKey(assignment)

  if (state && state.completedKeys instanceof Set && state.completedKeys.has(assignmentKey)) {
    return {
      skipped: true,
      assignmentKey,
    }
  }

  const result = await executeLikeTarget(ctx.bots, assignment, config)
  const marked = markAssignmentCompleted(state, assignment)

  if (marked) {
    logger.info(`daily progress ${state.completedCount}/${state.totalCount} for ${state.dateKey}`)
    await maybeSendCompletionNotice(ctx, state, config, logger)
  }

  return result
}

function scheduleDailyAssignments(ctx, assignments = [], config = {}, options = {}) {
  const logger = options.logger || createSilentLogger()
  const state = options.state || createPlanState(assignments)

  if (!Array.isArray(state.assignments) || !state.assignments.length) {
    state.assignments = getOrderedAssignments(assignments)
  }

  state.totalCount = state.assignments.length
  state.dateKey = state.dateKey || (state.assignments[0] ? state.assignments[0].dateKey : '')

  if (!(state.completedKeys instanceof Set)) {
    state.completedKeys = new Set()
  }

  if (!(state.timerDisposables instanceof Map)) {
    state.timerDisposables = new Map()
  }

  if (!Array.isArray(state.disposables)) {
    state.disposables = []
  }

  if (state.scheduled) {
    return state
  }

  for (const assignment of getOrderedAssignments(state)) {
    const assignmentKey = getAssignmentKey(assignment)
    const delay = Math.max(0, assignment.scheduledAt.getTime() - Date.now())

    const dispose = ctx.setTimeout(async () => {
      state.timerDisposables.delete(assignmentKey)

      if (state.completedKeys.has(assignmentKey)) {
        return null
      }

      try {
        return await executePlannedAssignment(ctx, state, assignment, config, { logger })
      } catch (error) {
        logger.warn(error)
        return null
      }
    }, delay)

    state.disposables.push(dispose)
    state.timerDisposables.set(assignmentKey, dispose)
  }

  state.scheduled = true
  return state
}

function scheduleNextDailyPlan(ctx, runtimeState = {}, config = {}, options = {}) {
  const logger = options.logger || createSilentLogger()
  const normalizedState = normalizeRuntimeState(runtimeState)
  const nowFn = typeof options.now === 'function' ? options.now : () => new Date()
  const randomFn = typeof options.random === 'function' ? options.random : Math.random
  const timeZone = config.timezone || 'Asia/Shanghai'
  const windowStart = config.windowStart || '08:00'

  const run = (anchorNow = nowFn()) => {
    const planState = getOrCreatePlanState(normalizedState, config, {
      now: anchorNow,
      random: randomFn,
    })

    if (!planState) {
      return null
    }

    scheduleDailyAssignments(ctx, planState.assignments, config, {
      ...options,
      logger,
      state: planState,
    })

    const preview = getOrderedAssignments(planState)
      .map((item) => `${item.name || item.userId} ${item.time}`)
      .join(', ')
    logger.info(`daily plan ${planState.dateKey}: ${preview}`)

    const firstAssignment = planState.assignments[0]
    const nextPlanBase = getNextScheduleDate(windowStart, timeZone, firstAssignment.scheduledAt)
    const nextPlanDelay = Math.max(0, nextPlanBase.getTime() - nowFn().getTime())
    const dispose = ctx.setTimeout(() => run(new Date(nextPlanBase.getTime() - 1000)), nextPlanDelay)
    normalizedState.disposables.push(dispose)

    return planState
  }

  return run()
}

function schedulePreviewNotification(ctx, runtimeState = {}, config = {}, options = {}) {
  const logger = options.logger || createSilentLogger()
  const normalizedState = normalizeRuntimeState(runtimeState)
  const nowFn = typeof options.now === 'function' ? options.now : () => new Date()
  const randomFn = typeof options.random === 'function' ? options.random : Math.random
  const timeZone = config.timezone || 'Asia/Shanghai'

  const schedule = (anchorNow = nowFn()) => {
    const triggerAt = getNextScheduleDate(PREVIEW_CLOCK_TIME, timeZone, anchorNow)
    const delay = Math.max(0, triggerAt.getTime() - anchorNow.getTime())

    const dispose = ctx.setTimeout(async () => {
      try {
        const planState = getOrCreatePlanState(normalizedState, config, {
          now: triggerAt,
          random: randomFn,
        })

        if (planState && !planState.previewSent) {
          const sent = await sendPreviewMessage(ctx.bots, planState, config)
          planState.previewSent = !!sent
          if (sent) {
            logger.info(`preview notice sent for ${planState.dateKey}`)
          }
        }
      } catch (error) {
        logger.warn(error)
      }

      schedule(new Date(triggerAt.getTime() + 1000))
    }, delay)

    normalizedState.disposables.push(dispose)
    return dispose
  }

  return schedule()
}

function getImmediateDelayMs(random = Math.random) {
  const value = Math.max(0, Math.min(0.999999999, Number(random())))
  const span = IMMEDIATE_DELAY_MAX_MS - IMMEDIATE_DELAY_MIN_MS
  return IMMEDIATE_DELAY_MIN_MS + Math.floor(value * (span + 1))
}

function defaultWait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function startImmediateRun(ctx, state, config = {}, options = {}) {
  const logger = options.logger || createSilentLogger()
  const wait = typeof options.wait === 'function' ? options.wait : defaultWait
  const random = typeof options.random === 'function' ? options.random : Math.random

  if (!state || !Array.isArray(state.assignments) || !state.assignments.length) {
    return state
  }

  if (state.immediateRunPromise) {
    return state.immediateRunPromise
  }

  const run = async () => {
    const pendingAssignments = getOrderedAssignments(state)
      .filter((assignment) => !state.completedKeys.has(getAssignmentKey(assignment)))

    for (let index = 0; index < pendingAssignments.length; index += 1) {
      const assignment = pendingAssignments[index]

      try {
        await executePlannedAssignment(ctx, state, assignment, config, { logger })
      } catch (error) {
        logger.warn(error)
      }

      if (index < pendingAssignments.length - 1) {
        await wait(getImmediateDelayMs(random))
      }
    }

    return state
  }

  state.immediateRunPromise = run().finally(() => {
    state.immediateRunPromise = null
  })

  return state.immediateRunPromise
}

function startLikeSchedulers(ctx, config = {}, options = {}) {
  const runtimeState = normalizeRuntimeState(options.state || {})
  scheduleNextDailyPlan(ctx, runtimeState, config, options)
  schedulePreviewNotification(ctx, runtimeState, config, options)
  return runtimeState
}

module.exports = {
  DAY_MS,
  buildCompletionMessage,
  buildPreviewMessage,
  clampLikeTimes,
  createDailyAssignments,
  createPlanState,
  executeLikeTarget,
  formatClockTime,
  getDateKey,
  getImmediatePlanState,
  getNextScheduleDate,
  getNextScheduleDelay,
  getOrCreatePlanState,
  parseClockTime,
  resolveLikeBot,
  scheduleDailyAssignments,
  scheduleNextDailyPlan,
  schedulePreviewNotification,
  sendCompletionMessage,
  sendPreviewMessage,
  startImmediateRun,
  startLikeSchedulers,
}
