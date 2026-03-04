-- Token Bucket Rate Limiting Algorithm (Atomic)
-- KEYS[1] = bucket key
-- ARGV[1] = capacity (max tokens)
-- ARGV[2] = refill_rate (tokens per second)
-- ARGV[3] = requested (tokens needed, default 1)
-- ARGV[4] = now (current timestamp in milliseconds)
-- Returns: {allowed (0|1), remaining_tokens, next_refill_time, retry_after_ms}

local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill_rate = tonumber(ARGV[2])
local requested = tonumber(ARGV[3])
local now = tonumber(ARGV[4])

local bucket = redis.call('HMGET', key, 'tokens', 'last_refill')
local tokens = tonumber(bucket[1])
local last_refill = tonumber(bucket[2])

if tokens == nil then
  tokens = capacity
  last_refill = now
end

-- Refill tokens based on elapsed time
local elapsed = math.max(0, now - last_refill)
local new_tokens = math.min(capacity, tokens + (elapsed / 1000.0) * refill_rate)

local allowed = 0
local retry_after = 0

if new_tokens >= requested then
  new_tokens = new_tokens - requested
  allowed = 1
else
  -- Calculate time needed to accumulate enough tokens
  local deficit = requested - new_tokens
  retry_after = math.ceil((deficit / refill_rate) * 1000)
end

-- Store updated bucket state with TTL
local ttl = math.ceil(capacity / refill_rate) * 2 + 1
redis.call('HMSET', key, 'tokens', new_tokens, 'last_refill', now)
redis.call('EXPIRE', key, ttl)

local reset_time = now + math.ceil(((capacity - new_tokens) / refill_rate) * 1000)
return {allowed, new_tokens, reset_time, retry_after}
