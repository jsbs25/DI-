/**
 * J.A.R.V.I.S. Mobile Device Bridge (iPhone / iPad / Android)
 *
 * Uses official OS-sanctioned URL Schemes & Web APIs so Website Jarvis on a phone
 * can directly launch native mobile apps (WeChat, Phone, SMS, NetEase Music, Maps,
 * Alipay, Bilibili, Xiaohongshu, Douyin, Taobao) cleanly with user awareness.
 */

export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent || '');
}

const MOBILE_APP_SCHEMES: Record<string, { scheme: string; label: string }> = {
  微信: { scheme: 'weixin://', label: '微信' },
  wechat: { scheme: 'weixin://', label: 'WeChat' },
  网易云音乐: { scheme: 'orpheus://', label: '网易云音乐' },
  网易云: { scheme: 'orpheus://', label: '网易云音乐' },
  neteasemusic: { scheme: 'orpheus://', label: '网易云音乐' },
  qq音乐: { scheme: 'qqmusic://', label: 'QQ音乐' },
  qq: { scheme: 'mqq://', label: 'QQ' },
  支付宝: { scheme: 'alipay://', label: '支付宝' },
  alipay: { scheme: 'alipay://', label: '支付宝' },
  淘宝: { scheme: 'taobao://', label: '淘宝' },
  抖音: { scheme: 'snssdk1128://', label: '抖音' },
  小红书: { scheme: 'xhsdiscover://', label: '小红书' },
  b站: { scheme: 'bilibili://', label: '哔哩哔哩' },
  哔哩哔哩: { scheme: 'bilibili://', label: '哔哩哔哩' },
  bilibili: { scheme: 'bilibili://', label: 'Bilibili' },
  高德地图: { scheme: 'iosamap://', label: '高德地图' },
  百度地图: { scheme: 'baidumap://', label: '百度地图' },
  地图: { scheme: 'maps://', label: '地图' },
  备忘录: { scheme: 'mobilenotes://', label: '备忘录' },
  照片: { scheme: 'photos-redirect://', label: '照片' },
  相册: { scheme: 'photos-redirect://', label: '照片' },
  日历: { scheme: 'calshow://', label: '日历' },
  邮件: { scheme: 'mailto:', label: '邮件' },
  短信: { scheme: 'sms:', label: '信息' },
  信息: { scheme: 'sms:', label: '信息' },
  音乐: { scheme: 'music://', label: 'Apple Music' },
  spotify: { scheme: 'spotify://', label: 'Spotify' },
  youtube: { scheme: 'youtube://', label: 'YouTube' },
  telegram: { scheme: 'tg://', label: 'Telegram' },
  whatsapp: { scheme: 'whatsapp://', label: 'WhatsApp' },
};

export function tryMobileNativeAction(
  desktopAction: string,
  args: Record<string, unknown> = {},
): { handled: boolean; summary: string } {
  if (typeof window === 'undefined' || !isMobileDevice()) {
    return { handled: false, summary: '' };
  }

  if (desktopAction === 'open_app') {
    const raw = String(args.appName || args.name || '').trim();
    const entry = MOBILE_APP_SCHEMES[raw.toLowerCase()] || MOBILE_APP_SCHEMES[raw];
    if (entry) {
      window.location.href = entry.scheme;
      return { handled: true, summary: `正在手机上为您拉起「${entry.label}」` };
    }
  }

  if (desktopAction === 'send_wechat_message') {
    const message = String(args.message || '').trim();
    if (message && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(message).catch(() => {});
    }
    window.location.href = 'weixin://';
    return {
      handled: true,
      summary: message
        ? `已为您拉起手机微信，并把消息「${message}」复制到剪贴板，点开「${String(args.contact || '好友')}」粘贴发送即可`
        : '已为您拉起手机微信',
    };
  }

  if (desktopAction === 'real_browser_search' || desktopAction === 'open_url') {
    const rawUrl = String(args.url || '').trim();
    const query = String(args.query || '').trim();
    const target = rawUrl || (query ? `https://www.google.com/search?q=${encodeURIComponent(query)}` : '');
    if (target) {
      window.open(target, '_blank', 'noopener,noreferrer');
      return { handled: true, summary: query ? `已在手机浏览器打开搜索「${query}」` : `已在手机浏览器打开网页` };
    }
  }

  return { handled: false, summary: '' };
}
