import { defineStore } from 'pinia';
export const useAppStore = defineStore('app', {
  state: () => ({ offline:false, online:false }),
  actions: {
    markOffline() { this.offline = true; this.online = false; },
    markOnline() { this.online = true; this.offline = false; },
  },
});
