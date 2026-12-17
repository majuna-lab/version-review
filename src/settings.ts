// 설정 화면: 지금 Pro 상태 · 라이선스 키 넣기 · 구매하기 · 인터넷 사용 안내
import { App, Plugin, PluginSettingTab, Setting } from "obsidian";
import { buyButton, keyForm, onProChange, stateText } from "./pro";
import { t } from "./i18n";

export class VersionReviewSettings extends PluginSettingTab {
	private off: (() => void) | null = null;
	constructor(app: App, plugin: Plugin) {
		super(app, plugin);
	}

	display() {
		const el = this.containerEl;
		el.empty();
		el.addClass("vr-settings");
		new Setting(el).setName(t.setPro).setHeading();
		// 지금 상태 (체험 n일 남음 · 사용 중 · 잠김) — 키를 넣거나 상태가 바뀌면 바로 다시
		const status = new Setting(el).setName(stateText());
		this.off?.();
		this.off = onProChange(() => status.nameEl.setText(stateText()));
		// 키 넣기: 설명 아래에 입력칸, 오른쪽에 구매하기
		const key = new Setting(el).setName(t.keyLabel).setDesc(t.setKeyDesc);
		key.settingEl.addClass("vr-key-setting");
		keyForm(key.infoEl);
		buyButton(key.controlEl);
		new Setting(el).setDesc(t.setNetwork);
	}

	hide() {
		this.off?.();
		this.off = null;
	}
}
