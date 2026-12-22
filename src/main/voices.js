'use strict';

// Curated list of Microsoft Edge "Read Aloud" neural voices.
const EDGE_VOICES = [
  { id: 'zh-CN-XiaoyiNeural', name: '晓伊', desc: '活泼女声', locale: 'zh-CN' },
  { id: 'zh-CN-XiaoxiaoNeural', name: '晓晓', desc: '温暖女声', locale: 'zh-CN' },
  { id: 'zh-CN-YunxiNeural', name: '云希', desc: '阳光男声', locale: 'zh-CN' },
  { id: 'zh-CN-YunjianNeural', name: '云健', desc: '激昂男声', locale: 'zh-CN' },
  { id: 'zh-CN-YunyangNeural', name: '云扬', desc: '新闻男声', locale: 'zh-CN' },
  { id: 'zh-CN-YunxiaNeural', name: '云夏', desc: '少年音', locale: 'zh-CN' },
  { id: 'zh-CN-liaoning-XiaobeiNeural', name: '晓北', desc: '东北女声', locale: 'zh-CN' },
  { id: 'zh-CN-shaanxi-XiaoniNeural', name: '晓妮', desc: '陕西女声', locale: 'zh-CN' },
  { id: 'zh-HK-HiuMaanNeural', name: '曉曼', desc: '粤语女声', locale: 'zh-HK' },
  { id: 'zh-HK-WanLungNeural', name: '雲龍', desc: '粤语男声', locale: 'zh-HK' },
  { id: 'zh-HK-HiuGaaiNeural', name: '曉佳', desc: '粤语女声', locale: 'zh-HK' },
  { id: 'zh-TW-HsiaoChenNeural', name: '曉臻', desc: '台湾女声', locale: 'zh-TW' },
  { id: 'zh-TW-HsiaoYuNeural', name: '曉雨', desc: '台湾女声', locale: 'zh-TW' },
  { id: 'zh-TW-YunJheNeural', name: '雲哲', desc: '台湾男声', locale: 'zh-TW' },
  { id: 'en-US-AriaNeural', name: 'Aria', desc: '美式女声', locale: 'en-US' },
  { id: 'en-US-JennyNeural', name: 'Jenny', desc: '美式女声', locale: 'en-US' },
  { id: 'en-US-GuyNeural', name: 'Guy', desc: '美式男声', locale: 'en-US' },
  { id: 'en-GB-SoniaNeural', name: 'Sonia', desc: '英式女声', locale: 'en-GB' },
  { id: 'en-GB-RyanNeural', name: 'Ryan', desc: '英式男声', locale: 'en-GB' },
  { id: 'ja-JP-NanamiNeural', name: '七海', desc: '日语女声', locale: 'ja-JP' },
  { id: 'ko-KR-SunHiNeural', name: '善熙', desc: '韩语女声', locale: 'ko-KR' }
];

// 豆包语音合成模型 2.0 voices (X-Api-Resource-Id: seed-tts-2.0).
const VOLC_VOICES_20 = [
  { id: 'zh_female_vv_uranus_bigtts', name: 'Vivi 2.0', desc: '活泼女声' },
  { id: 'zh_female_xiaohe_uranus_bigtts', name: '小何 2.0', desc: '甜美活泼 · 台湾口音' },
  { id: 'zh_male_m191_uranus_bigtts', name: '云舟 2.0', desc: '清爽沉稳男声' },
  { id: 'zh_male_taocheng_uranus_bigtts', name: '小天 2.0', desc: '清爽磁性男声' },
  { id: 'zh_female_meilinvyou_saturn_bigtts', name: '魅力女友 2.0', desc: '角色扮演女声' },
  { id: 'zh_male_dayi_saturn_bigtts', name: '大壹 2.0', desc: '沉稳男声' },
  { id: 'zh_female_jitangnv_saturn_bigtts', name: '鸡汤女 2.0', desc: '知性女声' },
  { id: 'zh_female_mizai_saturn_bigtts', name: '咪仔 2.0', desc: '侦探社女声' },
  { id: 'zh_male_ruyayichen_saturn_bigtts', name: '儒雅逸辰 2.0', desc: '儒雅男声' },
  { id: 'zh_female_santongyongns_saturn_bigtts', name: '通用女声 2.0', desc: '自然女声' },
  { id: 'zh_female_xueayi_saturn_bigtts', name: '雪姨 2.0', desc: '绘本讲述' }
];

// 豆包语音合成模型 1.0 voices (X-Api-Resource-Id: seed-tts-1.0 / seed-tts-1.0-concurr, and legacy v1 API).
const VOLC_VOICES_10 = [
  { id: 'zh_female_shuangkuaisisi_moon_bigtts', name: '爽快思思 1.0', desc: '通用女声' },
  { id: 'zh_female_wanwanxiaohe_moon_bigtts', name: '湾湾小何 1.0', desc: '甜美女声' },
  { id: 'zh_male_shaonianzixin_moon_bigtts', name: '少年梓辛 1.0', desc: '少年音' },
  { id: 'zh_female_wanqudashu_moon_bigtts', name: '湾区大叔 1.0', desc: '方言女声' },
  { id: 'zh_male_beijingxiaoye_moon_bigtts', name: '北京小爷 1.0', desc: '北京口音' },
  { id: 'zh_female_daimengchuanmei_moon_bigtts', name: '呆萌川妹 1.0', desc: '四川口音' },
  { id: 'zh_male_guozhoudege_moon_bigtts', name: '广州德哥 1.0', desc: '粤语男声' },
  { id: 'zh_female_roumeinvyou_moon_bigtts', name: '柔美女友 1.0', desc: '角色扮演' },
  { id: 'zh_female_sajiaonvyou_moon_bigtts', name: '撒娇学妹 1.0', desc: '角色扮演' },
  { id: 'zh_male_shenyeboke_moon_bigtts', name: '深夜播客 1.0', desc: '播客男声' }
];

module.exports = { EDGE_VOICES, VOLC_VOICES_20, VOLC_VOICES_10 };
