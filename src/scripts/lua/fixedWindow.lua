-- Fixed Window Rate Limiting Algorithm (Atomic)
-- KEYS[1] = window key
-- ARGV[1] = limit
-- ARGV[2] = window_ms
-- ARGV[3] = now (timestamp ms)
-- Returns: {allowed (0|1), current_count, reset_time, retry_after_ms}

local key = KEYS[1]
local limit = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local now = tonumber(ARGV[3])

local window_id = math.floor(now / window_ms)
local window_key = key .. ':' .. window_id
local reset_time = (window_id + 1) * window_ms

local count = redis.call('INCR', window_key)

if count == 1 then
  redis.call('PEXPIRE', window_key, window_ms)
end

local allowed = 0
local retry_after = 0

if count <= limit then
  allowed = 1
else
  retry_after = reset_time - now
end

return {allowed, count, reset_time, math.max(0, retry_after)}
