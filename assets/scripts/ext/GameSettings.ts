/**
 * GameSettings.ts —— App 设置（声音/震动/剧情）持久化与运行时应用。
 * 设置只影响表现层，不参与战斗或资源结算；服务端权威数据不受影响。
 */
import { director, AudioSource, sys } from 'cc';

export interface SettingsData {
    musicOn: boolean;
    musicVolume: number;   // 0~1
    sfxOn: boolean;
    sfxVolume: number;     // 0~1
    vibration: boolean;
    autoDrama: boolean;    // 启动时自动播放开场短剧
}

const STORAGE_KEY = 'sanguozhi_settings_v1';

class GameSettingsImpl {
    public data: SettingsData = {
        musicOn: true, musicVolume: 0.6,
        sfxOn: true, sfxVolume: 0.8,
        vibration: true, autoDrama: true,
    };

    constructor() { this.load(); }

    public load(): void {
        try {
            const raw = sys.localStorage.getItem(STORAGE_KEY);
            if (!raw) return;
            const s = JSON.parse(raw);
            if (!s || typeof s !== 'object') return;
            const num = (v: any, d: number) => Number.isFinite(Number(v)) ? Math.max(0, Math.min(1, Number(v))) : d;
            this.data.musicOn = s.musicOn !== false;
            this.data.sfxOn = s.sfxOn !== false;
            this.data.musicVolume = num(s.musicVolume, this.data.musicVolume);
            this.data.sfxVolume = num(s.sfxVolume, this.data.sfxVolume);
            this.data.vibration = s.vibration !== false;
            this.data.autoDrama = s.autoDrama !== false;
        } catch (e) { console.warn('[Settings] load failed', e); }
    }

    public save(): void {
        try { sys.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data)); }
        catch (e) { console.warn('[Settings] save failed', e); }
    }

    /** 应用音量到场景中所有 AudioSource（按节点名区分音乐/音效）。 */
    public apply(): void {
        this.save();
        const music = this.data.musicOn ? this.data.musicVolume : 0;
        const sfx = this.data.sfxOn ? this.data.sfxVolume : 0;
        try {
            const scene = director.getScene();
            if (scene) {
                const sources = scene.getComponentsInChildren(AudioSource);
                for (const s of sources) {
                    const name = (s.node && s.node.name ? s.node.name : '').toLowerCase();
                    if (name.indexOf('music') >= 0 || name.indexOf('bgm') >= 0) s.volume = music;
                    else if (name.indexOf('sfx') >= 0 || name.indexOf('effect') >= 0) s.volume = sfx;
                }
            }
        } catch (e) { /* 场景尚未就绪时忽略 */ }
        // Web 构建中若暴露 cc.audioEngine，则同步全局音量
        try {
            const engine: any = (globalThis as any).cc && (globalThis as any).cc.audioEngine;
            if (engine) {
                if (engine.setMusicVolume) engine.setMusicVolume(music);
                if (engine.setEffectsVolume) engine.setEffectsVolume(sfx);
            }
        } catch (e) { /* 忽略 */ }
    }

    /** 触感反馈（设置关闭时静默）。 */
    public vibrate(ms = 18): void {
        if (!this.data.vibration) return;
        try {
            const nav: any = typeof navigator !== 'undefined' ? navigator : null;
            if (nav && typeof nav.vibrate === 'function') nav.vibrate(ms);
        } catch (e) { /* 不支持震动时忽略 */ }
    }
}

export const GameSettings = new GameSettingsImpl();
