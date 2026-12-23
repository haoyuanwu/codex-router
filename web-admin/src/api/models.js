import request from './request.js';

export const getModels = () => request.get('/models', { skipGlobalError:true });
