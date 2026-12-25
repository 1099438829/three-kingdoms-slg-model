import { EditBox, Label, Node, resources, Sprite, SpriteFrame, sys, tween } from 'cc';
import LifecycleAPI, {
    LifecycleChatMessage,
    LifecycleCheckoutResponse,
    LifecycleMail,
    LifecyclePlayer,
    LifecycleProduct,
    LifecycleStats,
} from '../network/LifecycleClient';
import { autoFitPanel, ModalHandle, UiKit, UITheme } from './UiKit';
import { GameConfig } from '../config/GameConfig';

export type LifecycleTab = 'shop' | 'points' | 'mail' | 'chat' | 'account' | 'gm' | 'checkout' | 'settings';

const TABS: Array<[LifecycleTab, string]> = [
    ['shop', '商城'], ['points', '积分'], ['mail', '邮件'],
    ['chat', '聊天'], ['account', '账号'], ['gm', 'GM'], ['settings', '服务'],
];

const REWARD_NAMES: Record<string, string> = {
    food: '食物', wood: '木材', stone: '石料', gold: '金币', gems: '宝石', points: '积分',
    energy: '能量', tickets: '抽卡券', seasonCoin: '赛季币', speedupMin: '加速分钟',
    'item:mat_iron': '铁锭', 'item:item_speedup_build': '建筑加速', 'item:item_attack_boost': '攻击加成',
};

/** A self-contained life-service panel.  It uses UiKit rather than changing the
 * existing RokMain layout, so the current game UI remains the visual baseline. */
export default class Lifecycle {
    private static current: Lifecycle | null = null;

    public static open(tab: LifecycleTab = 'shop'): void {
        if (!UiKit.canvas()) {
            console.warn('[Lifecycle] Canvas is not ready');
            return;
        }
        if (Lifecycle.current) Lifecycle.current.close();
        const instance = new Lifecycle();
        Lifecycle.current = instance;
        instance.show(tab);
    }

    private handle: ModalHandle | null = null;
    private tabBar: Node | null = null;
    private body: Node | null = null;
    private tab: LifecycleTab = 'shop';
    private player: LifecyclePlayer | null = null;
    private products: LifecycleProduct[] = [];
    private mails: LifecycleMail[] = [];
    private messages: LifecycleChatMessage[] = [];
    private stats: LifecycleStats | null = null;
    private chatChannel = 'world';
    private paymentChannel = 'stripe';
    private checkout: LifecycleCheckoutResponse | null = null;
    private message = '';
    private busy = false;

    private show(tab: LifecycleTab): void {
        const canvas = UiKit.canvas();
        if (!canvas) {
            console.warn('[Lifecycle] Canvas is not ready');
            return;
        }
        this.tab = tab;
        this.handle = UiKit.modal(canvas, {
            title: '生活服务', width: 720, height: 1080, closeOnMask: true,
            onClose: () => { if (Lifecycle.current === this) Lifecycle.current = null; },
        });
        // UiKit.modal starts a scale-in tween. Stop it before applying the
        // safe-area fit, otherwise the tween would overwrite landscape scaling.
        tween(this.handle.panel).stop();
        autoFitPanel(this.handle.layer, this.handle.panel, 720, 1080);
        this.tabBar = UiKit.node('LifecycleTabs', this.handle.panel, 0, 365, 660, 54);
        this.body = UiKit.node('LifecycleBody', this.handle.panel, 0, -45, 660, 790);
        this.render();
        this.refresh();
    }

    public close(): void {
        if (this.handle) this.handle.close();
        this.handle = null;
        if (Lifecycle.current === this) Lifecycle.current = null;
    }

    private label(parent: Node, text: string, x: number, y: number, w: number, h: number,
        size = 16, color = UITheme.color.text, align = Label.HorizontalAlign.CENTER): Label {
        const node = UiKit.node('Text', parent, x, y, w, h);
        const label = UiKit.label(node, text, size, color, align);
        label.overflow = Label.Overflow.SHRINK;
        return label;
    }

    private button(parent: Node, text: string, x: number, y: number, w: number, h: number,
        callback: () => void, color = UITheme.color.slotActive, enabled = true): Node {
        return UiKit.mkButton(parent, 'Action', x, y, w, h, text, callback, color, enabled);
    }

    private edit(parent: Node, placeholder: string, x: number, y: number, w: number, h: number,
        password = false): EditBox {
        const node = UiKit.node('Input', parent, x, y, w, h);
        UiKit.rect(node, UITheme.color.panelDeep, 255, 8);
        const input = node.addComponent(EditBox);
        input.placeholder = placeholder;
        input.string = '';
        input.inputMode = EditBox.InputMode.SINGLE_LINE;
        if (password) input.inputFlag = EditBox.InputFlag.PASSWORD;
        return input;
    }

    private image(parent: Node, asset: string, x: number, y: number, w: number, h: number): Node {
        const node = UiKit.node('Image', parent, x, y, w, h);
        UiKit.rect(node, UITheme.color.panelDeep, 220, 8);
        const sprite = node.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        resources.load(`lifecycle/${asset}/spriteFrame`, SpriteFrame, (error, frame) => {
            if (error || !frame || !node.isValid || !sprite.isValid) return;
            sprite.spriteFrame = frame;
        });
        return node;
    }

    private render(): void {
        if (!this.handle || !this.tabBar || !this.body) return;
        this.tabBar.removeAllChildren();
        this.body.removeAllChildren();
        const tabW = 660 / TABS.length;
        TABS.forEach(([id, name], index) => {
            const x = (index - (TABS.length - 1) / 2) * tabW;
            this.button(this.tabBar!, name, x, 0, tabW - 6, 46,
                () => { this.tab = id; this.checkout = null; this.message = ''; this.render(); this.refresh(); },
                this.tab === id ? UITheme.color.slotActive : UITheme.color.slot);
        });
        if (!LifecycleAPI.authenticated && this.tab !== 'gm' && this.tab !== 'checkout' && this.tab !== 'settings') {
            this.renderLogin();
            return;
        }
        switch (this.tab) {
            case 'points': this.renderProducts('points'); break;
            case 'mail': this.renderMail(); break;
            case 'chat': this.renderChat(); break;
            case 'account': this.renderAccount(); break;
            case 'gm': this.renderGM(); break;
            case 'checkout': this.renderCheckout(); break;
            case 'settings': this.renderConnectionSettings(); break;
            default: this.renderProducts('gems'); break;
        }
        this.label(this.body, this.busy ? '正在同步服务数据…' : this.message, 0, -365, 620, 34, 14,
            this.message.startsWith('错误') ? UITheme.color.danger : UITheme.color.sub);
    }

    private renderLogin(): void {
        const body = this.body!;
        this.label(body, '账号登录 / 注册', 0, 300, 600, 48, 26, UITheme.color.gold);
        this.label(body, '使用独立账号体系，密码不会保存在本地。', 0, 255, 600, 30, 14, UITheme.color.sub);
        const username = this.edit(body, '用户名（4-32 位字母、数字或下划线）', 0, 175, 540, 54);
        const password = this.edit(body, '密码（至少 8 位）', 0, 105, 540, 54, true);
        const nickname = this.edit(body, '昵称（注册时填写）', 0, 35, 540, 54);
        this.button(body, '登录', -135, -55, 250, 56, () => {
            const name = username.string.trim();
            const pwd = password.string;
            this.action(async () => {
                const result = await LifecycleAPI.login(name, pwd);
                this.player = result.player;
                this.message = `欢迎回来，${result.account.nickname}`;
                this.tab = 'shop';
            });
        });
        this.button(body, '注册新账号', 135, -55, 250, 56, () => {
            const name = username.string.trim();
            const pwd = password.string;
            const nick = nickname.string.trim() || name;
            this.action(async () => {
                const result = await LifecycleAPI.register(name, pwd, nick);
                this.player = result.player;
                this.message = '注册成功，新手邮件已送达';
                this.tab = 'mail';
            });
        }, UITheme.color.green);
        const hint = this.busy ? '正在验证账号…' : this.message || '未配置后端时会显示网络错误；现有离线演示玩法不受影响。';
        this.label(body, hint, 0, -155, 600, 54, 13,
            this.message.startsWith('错误') ? UITheme.color.danger : UITheme.color.dim);
    }

    private async refreshData(): Promise<void> {
        if (!LifecycleAPI.authenticated && this.tab !== 'gm') return;
        if (this.tab === 'shop' || this.tab === 'points') {
            const result = await LifecycleAPI.shop();
            this.player = result.player;
            this.products = result.products;
        } else if (this.tab === 'mail') {
            const result = await Promise.all([LifecycleAPI.mail(), LifecycleAPI.me()]);
            this.mails = result[0];
            this.player = result[1];
        } else if (this.tab === 'chat') {
            this.messages = await LifecycleAPI.chat(this.chatChannel, 50);
        } else if (this.tab === 'account') {
            this.player = await LifecycleAPI.me();
        } else if (this.tab === 'gm' && LifecycleAPI.gmToken) {
            this.stats = await LifecycleAPI.gmOverview();
        }
    }

    private async refresh(): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        this.render();
        try { await this.refreshData(); }
        catch (e) { this.message = `错误：${this.errorText(e)}`; }
        finally {
            this.busy = false;
            this.render();
        }
    }

    private async action(fn: () => Promise<void>): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        this.message = '';
        this.render();
        try {
            await fn();
            if (this.tab !== 'checkout') await this.refreshData();
        } catch (e) {
            this.message = `错误：${this.errorText(e)}`;
        } finally {
            this.busy = false;
            this.render();
        }
    }

    private errorText(error: any): string {
        return error && error.message ? String(error.message) : String(error || '未知错误');
    }

    private selectPaymentChannel(channel: 'stripe' | 'mock'): void {
        if (this.busy) return;
        if (this.tab === 'checkout' && this.checkout && this.checkout.order.channel !== channel) {
            const productId = this.checkout.order.productId;
            this.action(async () => {
                this.paymentChannel = channel;
                this.checkout = await LifecycleAPI.checkout(productId, channel);
                this.message = channel === 'mock' ? '已创建开发支付订单' : '已创建 Stripe 支付订单';
            });
            return;
        }
        this.paymentChannel = channel;
        this.message = channel === 'mock' ? '开发支付仅在后端显式开启时可用' : '下次下单使用 Stripe';
        this.render();
    }

    private renderProducts(currency: 'gems' | 'points'): void {
        const body = this.body!;
        const title = currency === 'points' ? '积分商店' : '普通商城';
        this.label(body, title, -220, 325, 260, 42, 25, UITheme.color.gold, Label.HorizontalAlign.LEFT);
        this.label(body, this.player ? `宝石 ${this.player.gems} · 积分 ${this.player.points}` : '正在加载钱包…',
            170, 325, 300, 36, 15, UITheme.color.sub);
        const products = this.products.filter(p => p.active && (currency === 'points' ? p.currency === 'points' : p.currency !== 'points'));
        if (!products.length) {
            this.label(body, this.busy ? '商品加载中…' : '暂无商品或请检查登录状态', 0, 100, 600, 50, 17, UITheme.color.dim);
            return;
        }
        if (currency === 'gems') this.image(body, 'shop_banner', 0, 280, 620, 56);
        const cardW = 300, cardH = 128;
        const firstY = currency === 'gems' ? 180 : 225;
        const rowGap = currency === 'gems' ? 135 : 145;
        products.slice(0, 8).forEach((product, index) => {
            const col = index % 2, row = Math.floor(index / 2);
            const x = col === 0 ? -155 : 155;
            const y = firstY - row * rowGap;
            const card = UiKit.node('Product', body, x, y, cardW, cardH);
            UiKit.rect(card, UITheme.color.panelAlt, 245, 12);
            this.label(card, product.name, 0, 40, cardW - 20, 28, 17, UITheme.color.text);
            this.label(card, product.description, 0, 10, cardW - 20, 26, 14, UITheme.color.sub);
            const isCash = product.currency === 'cash';
            const price = isCash ? `¥${(product.price / 100).toFixed(2)}` : currency === 'points' ? `${product.price} 积分` : `${product.price} 宝石`;
            this.label(card, price, -65, -cardH / 2 + 24, 150, 28, 15, UITheme.color.gold);
            this.button(card, isCash ? '收银台' : '兑换', 85, -cardH / 2 + 24, 120, 38, () => {
                this.action(async () => {
                    if (isCash) {
                        this.checkout = await LifecycleAPI.checkout(product.id, this.paymentChannel);
                        this.tab = 'checkout';
                        this.message = '订单已创建，请完成支付';
                    } else {
                        this.player = await LifecycleAPI.buy(product.id);
                        this.message = `已兑换：${product.name}`;
                    }
                });
            }, isCash ? UITheme.color.slotActive : UITheme.color.green, !this.busy);
        });
        if (currency === 'gems' && products.some(p => p.currency === 'cash')) {
            this.label(body, '支付渠道', -235, -325, 130, 36, 13, UITheme.color.sub);
            this.button(body, 'Stripe', -75, -325, 140, 36,
                () => this.selectPaymentChannel('stripe'),
                this.paymentChannel === 'stripe' ? UITheme.color.slotActive : UITheme.color.slot);
            this.button(body, '模拟（开发）', 100, -325, 190, 36,
                () => this.selectPaymentChannel('mock'),
                this.paymentChannel === 'mock' ? UITheme.color.slotActive : UITheme.color.slot);
        }
    }

    private renderMail(): void {
        const body = this.body!;
        this.image(body, 'mail_icon', 285, 325, 42, 42);
        this.label(body, `邮件 · 未读 ${this.player ? this.player.mail.filter(m => !m.read).length : 0}`,
            -220, 325, 600, 40, 23, UITheme.color.gold, Label.HorizontalAlign.LEFT);
        if (!this.mails.length) {
            this.label(body, this.busy ? '邮件加载中…' : '暂无邮件', 0, 100, 600, 50, 17, UITheme.color.dim);
            return;
        }
        this.mails.slice(0, 5).forEach((mail, index) => {
            const y = 235 - index * 122;
            const card = UiKit.node('Mail', body, 0, y, 620, 108);
            UiKit.rect(card, UITheme.color.panelAlt, 240, 10);
            this.label(card, `${mail.sender} · ${mail.subject}`, -290, 28, 450, 28, 16,
                UITheme.color.text, Label.HorizontalAlign.LEFT);
            this.label(card, `${mail.body}\n${this.formatRewards(mail.rewards)}`, -290, -18, 450, 54, 13,
                UITheme.color.sub, Label.HorizontalAlign.LEFT);
            this.button(card, mail.claimed ? '已领取' : '领取', 235, 0, 110, 42, () => {
                this.action(async () => {
                    this.player = await LifecycleAPI.claimMail(mail.id);
                    this.message = mail.claimed ? '邮件已领取' : `已领取：${mail.subject}`;
                });
            }, mail.claimed ? UITheme.color.slot : UITheme.color.green, !mail.claimed);
        });
    }

    private renderChat(): void {
        const body = this.body!;
        this.label(body, '聊天频道', -220, 325, 180, 38, 22, UITheme.color.gold, Label.HorizontalAlign.LEFT);
        this.button(body, '世界', -70, 325, 120, 42, () => { this.chatChannel = 'world'; this.render(); this.refresh(); },
            this.chatChannel === 'world' ? UITheme.color.slotActive : UITheme.color.slot);
        this.button(body, '联盟', 70, 325, 120, 42, () => { this.chatChannel = 'alliance'; this.render(); this.refresh(); },
            this.chatChannel === 'alliance' ? UITheme.color.slotActive : UITheme.color.slot);
        this.messages.slice(-7).forEach((message, index) => {
            const y = 245 - index * 62;
            this.label(body, `${message.nickname}：${message.body}`, 0, y, 610, 54, 14,
                index % 2 ? UITheme.color.sub : UITheme.color.text, Label.HorizontalAlign.LEFT);
        });
        const input = this.edit(body, '输入聊天内容（最多 200 字）', 0, -245, 450, 54);
        this.button(body, '发送', 250, -245, 120, 54, () => {
            const text = input.string.trim();
            if (!text) { this.message = '错误：请输入聊天内容'; this.render(); return; }
            this.action(async () => {
                await LifecycleAPI.sendChat(this.chatChannel, text);
                input.string = '';
                this.message = '消息已发送';
            });
        }, UITheme.color.green);
    }

    private renderAccount(): void {
        const body = this.body!;
        this.label(body, '账号中心', 0, 315, 600, 44, 26, UITheme.color.gold);
        if (!this.player) {
            this.label(body, '正在加载账号信息…', 0, 100, 600, 40, 17, UITheme.color.dim);
            return;
        }
        this.label(body, `${this.player.nickname}  ·  UID ${this.player.accountId}`, 0, 235, 600, 38, 20, UITheme.color.text);
        this.label(body, `金币 ${this.player.gold}    宝石 ${this.player.gems}    积分 ${this.player.points}\n能量 ${this.player.energy}    抽卡券 ${this.player.tickets}    加速 ${this.player.speedupMin} 分钟`,
            0, 145, 600, 90, 17, UITheme.color.sub);
        this.label(body, `背包物品 ${Object.keys(this.player.inventory || {}).length} 种 · 邮件 ${this.player.mail.length} 封`,
            0, 55, 600, 34, 15, UITheme.color.sub);
        this.button(body, '退出登录', 0, -70, 260, 56, () => {
            this.action(async () => {
                await LifecycleAPI.logout();
                this.player = null;
                this.message = '已安全退出登录';
                this.tab = 'shop';
            });
        }, UITheme.color.danger);
        this.label(body, '会话令牌仅保存在此设备；退出会撤销当前令牌。', 0, -170, 600, 44, 13, UITheme.color.dim);
    }

    private renderCheckout(): void {
        const body = this.body!;
        this.button(body, '← 返回商城', -220, 325, 180, 42, () => { this.tab = 'shop'; this.checkout = null; this.render(); this.refresh(); },
            UITheme.color.slot);
        this.label(body, '支付收银台', 80, 325, 300, 42, 25, UITheme.color.gold);
        if (!this.checkout) {
            this.label(body, '请选择支付商品后进入收银台', 0, 100, 600, 44, 17, UITheme.color.dim);
            return;
        }
        const order = this.checkout.order;
        this.label(body, `订单 ${order.orderNo}\n金额 ${(order.amountCents / 100).toFixed(2)} CNY · ${order.status}`,
            0, 230, 610, 74, 16, UITheme.color.text);
        this.label(body, '支付渠道', 0, 145, 600, 30, 15, UITheme.color.sub);
        this.button(body, 'Stripe', -120, 95, 220, 46, () => this.selectPaymentChannel('stripe'),
            this.paymentChannel === 'stripe' ? UITheme.color.slotActive : UITheme.color.slot);
        this.button(body, '模拟（开发）', 120, 95, 220, 46, () => this.selectPaymentChannel('mock'),
            this.paymentChannel === 'mock' ? UITheme.color.slotActive : UITheme.color.slot);
        if (order.channel === 'mock' && this.checkout.checkout.payload.mock_token) {
            this.button(body, '模拟支付完成', 0, 0, 280, 58, () => {
                this.action(async () => {
                    const result = await LifecycleAPI.confirmMock(order.orderNo, this.checkout!.checkout.payload.mock_token);
                    this.player = result.player;
                    this.message = '模拟支付已完成，物品已发放';
                    this.tab = 'shop';
                });
            }, UITheme.color.green);
        } else if (this.checkout.checkout.url) {
            this.button(body, '打开收银台', 0, 0, 280, 58, () => {
                try { sys.openURL(this.checkout!.checkout.url); }
                catch (e) { this.message = '错误：当前平台无法打开支付链接'; this.render(); }
            });
        }
        this.label(body, '真实支付由服务端验签并幂等发货；请勿在客户端篡改金额。', 0, -145, 610, 54, 13, UITheme.color.dim);
    }

    private renderConnectionSettings(): void {
        const body = this.body!;
        this.label(body, '服务连接', 0, 325, 600, 42, 25, UITheme.color.gold);
        this.label(body, '地址仅保存在本设备；Web 未配置时使用当前页面同源。', 0, 270, 620, 34, 13, UITheme.color.sub);
        this.label(body, 'HTTP API origin', -290, 215, 580, 26, 14, UITheme.color.text, Label.HorizontalAlign.LEFT);
        const web = this.edit(body, 'https://api.example.com', 0, 165, 570, 48);
        web.string = GameConfig.resolveWebUrl();
        this.label(body, 'Legacy WebSocket URL（留空则离线演示）', -290, 105, 580, 26, 14, UITheme.color.text, Label.HorizontalAlign.LEFT);
        const server = this.edit(body, 'wss://game.example.com/ws', 0, 55, 570, 48);
        server.string = GameConfig.resolveServerUrl();
        this.label(body, '支付返回页 origin', -290, -5, 580, 26, 14, UITheme.color.text, Label.HorizontalAlign.LEFT);
        const app = this.edit(body, 'https://game.example.com', 0, -55, 570, 48);
        app.string = GameConfig.resolveAppUrl();
        this.button(body, '保存连接配置', 0, -145, 260, 48, () => {
            if (!GameConfig.setConnectionSettings(server.string.trim(), web.string.trim(), app.string.trim())) {
                this.message = '错误：请使用有效的 http(s) 或 ws(s) 地址';
                this.render();
                return;
            }
            this.message = '连接配置已保存，无需重新打包';
            this.render();
        }, UITheme.color.green);
        this.button(body, '清除自定义地址', 0, -215, 240, 42, () => {
            GameConfig.setConnectionSettings('', '', '');
            this.message = '已恢复默认连接方式';
            this.render();
        }, UITheme.color.slot);
        this.label(body, 'Android 必须填写可访问的 HTTP API origin；支付返回地址应指向可打开游戏页面的公开 origin。\n不要在这里填写数据库密码、Stripe 密钥或 GM 令牌。',
            0, -305, 620, 76, 12, UITheme.color.dim);
    }

    private renderGM(): void {
        const body = this.body!;
        this.image(body, 'gm_icon', 285, 325, 42, 42);
        this.label(body, 'GM 后台', -220, 325, 180, 40, 24, UITheme.color.gold, Label.HorizontalAlign.LEFT);
        const token = this.edit(body, 'GM Admin Token（由环境变量分配）', 0, 255, 540, 50, true);
        token.string = LifecycleAPI.gmToken;
        this.button(body, '应用令牌', 0, 190, 220, 44, () => {
            LifecycleAPI.setGMToken(token.string.trim());
            this.message = 'GM 令牌已应用于当前会话（不持久化）';
            this.render();
            this.refresh();
        }, UITheme.color.slot);
        if (!LifecycleAPI.gmToken) {
            this.label(body, '后端未配置 GM_ADMIN_TOKEN 时，所有 GM 接口均会拒绝访问。', 0, 40, 600, 70, 14, UITheme.color.dim);
            return;
        }
        const target = this.edit(body, '目标用户名', -145, 115, 300, 48);
        this.label(body, this.stats ? `账号 ${this.stats.accounts} · 订单 ${this.stats.orders} · 已发货 ${this.stats.deliveredOrders}` : '正在加载概览…',
            0, 45, 610, 34, 15, UITheme.color.sub);
        this.button(body, '刷新概览', -180, -25, 180, 44, () => this.refresh(), UITheme.color.slot);
        this.button(body, '发送测试邮件', 0, -25, 180, 44, () => {
            const username = target.string.trim();
            this.action(async () => {
                await LifecycleAPI.gmSendMail(username, 'GM 通知', '这是一封由 GM 后台发送的测试邮件。', { points: 100 });
                this.message = '测试邮件已发送';
            });
        }, UITheme.color.green);
        this.button(body, '发放 100 积分', 180, -25, 180, 44, () => {
            const username = target.string.trim();
            this.action(async () => {
                await LifecycleAPI.gmGrant(username, { points: 100 });
                this.message = '积分已发放';
            });
        }, UITheme.color.green);
        this.label(body, 'GM 操作会写入审计日志；实际部署请使用强令牌并定期轮换。', 0, -115, 610, 54, 13, UITheme.color.dim);
    }

    private formatRewards(rewards: Record<string, number>): string {
        return Object.keys(rewards || {}).map(key => `${REWARD_NAMES[key] || key} ×${rewards[key]}`).join(' · ');
    }
}

