import { _decorator, Component, Label } from 'cc';
const { ccclass } = _decorator;

@ccclass('FlagCountdown')
export default class FlagCountdown extends Component {
    private endAt = 0;
    private lab: Label = null;
    public init(endAt: number, lab: Label): void { this.endAt = endAt; this.lab = lab; }
    update(): void {
        if (!this.lab) return;
        const left = Math.max(0, Math.ceil((this.endAt - Date.now()) / 1000));
        this.lab.string = left > 0 ? `${Math.floor(left / 60)}:${('0' + left % 60).slice(-2)}` : '';
        if (left <= 0) this.enabled = false;
    }
}
