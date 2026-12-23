import axios from 'axios';
import { ElMessage } from 'element-plus';

const service = axios.create({ baseURL:'/_admin/api', timeout:15000, headers:{'X-Router-Monitor':'1'} });
let app;
export function bindAppStore(store) { app = store; }
service.interceptors.response.use(
  response => {
    app?.markOnline();
    return response.data;
  },
  error => {
    if (axios.isCancel(error)) return Promise.reject(error);
    if (!error.response && error.code !== 'ECONNABORTED') app?.markOffline();
    if (!error.config?.skipGlobalError) ElMessage.error(error.response?.data?.error?.message || '无法读取本机数据');
    return Promise.reject(error);
  }
);
export default service;
