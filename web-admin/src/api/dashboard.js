import request from './request.js';

export function getUsageStats(scope,days,signal) {
  return request.get('/usage',{
    headers:{'X-Router-Monitor':'1'}, params:{scope,days}, signal,
    skipGlobalError:true, timeout:12500,
  });
}
