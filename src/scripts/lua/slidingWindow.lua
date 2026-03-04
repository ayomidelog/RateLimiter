-- Sliding Window Log Rate Limiting Algorithm (Atomic)
-- KEYS[1] = window key
-- ARGV[1] = limit
-- ARGV[2] = window_ms
-- ARGV[3] = now (timestamp ms)
-- ARGV[4] = request_id (unique ID for this request)
-- Returns: {allowed (0|1), current_count, reset_time, retry_after_ms}

local key = KEYS[1]
local limit = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local request_id = ARGV[4]
local window_start = now - window_ms

-- Remove expired entries
redis.call('ZREMRANGEBYSCORE', key, '-inf', window_start)

-- Count current entries
local count = redis.call('ZCARD', key)

local allowed = 0
local retry_after = 0

if count < limit then
  -- Add current request
  redis.call('ZADD', key, now, request_id .. ':' .. now)
  count = count + 1
  allowed = 1
else
  -- Find oldest entry to calculate retry_after
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  if oldest[2] then
    retry_after = math.ceil(tonumber(oldest[2]) + window_ms - now)
  end
end

-- Set TTL on the key
redis.call('PEXPIRE', key, window_ms)

local reset_time = now + window_ms
return {allowed, count, reset_time, math.max(0, retry_after)}
