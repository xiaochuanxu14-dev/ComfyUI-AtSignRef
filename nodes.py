"""
AtSignCLIPTextEncode - 增强版CLIPTextEncode，支持@角色名图片选择

功能：
1. 完全兼容 CLIPTextEncode — 接收text + clip，输出 CONDITIONING
2. 额外接收 IMAGE 输入（1/2/3/4/background）
3. 无条件转发所有IMAGE输入到对应输出口（串联工作流用）
4. map_config 配置：@角色名=输入口索引（前端缩略图面板用）
5. text 框中输入 @ 时，前端JS弹出角色图片选择浮层
6. 选择后自动填入 @角色名 到文本框
7. CLIP编码时自动移除 @标记，保留纯净文本
8. 输出：CONDITIONING + parsed_text + 1_img ~ bg_img

使用方式：
- 直接替换工作流中的 CLIPTextEncode 节点
- 把原来 CLIPTextEncode 的连线接到此节点
- 把 LoadImage 的 IMAGE 输出连到此节点对应输入口
- 把此节点的1_img~bg_img输出连到下游（如LiconMSR的对应输入）
"""

import re
import torch


class AtSignCLIPTextEncode:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "map_config": ("STRING", {
                    "multiline": True,
                    "default": "@角色A=1\n@角色B=2\n@角色C=3\n@角色D=4\n@背景=bg",
                    "placeholder": "配置@角色名=输入口索引\n每行一条"
                }),
                "text": ("STRING", {
                    "multiline": True,
                    "dynamicPrompts": True,
                    "placeholder": "输入提示词，输入 @ 时会出现角色图片选择器"
                }),
                "clip": ("CLIP",),
            },
            "optional": {
                "1": ("IMAGE",),
                "2": ("IMAGE",),
                "3": ("IMAGE",),
                "4": ("IMAGE",),
                "background": ("IMAGE",),
            },
        }

    RETURN_TYPES = ("CONDITIONING", "STRING", "IMAGE", "IMAGE", "IMAGE", "IMAGE", "IMAGE")
    RETURN_NAMES = ("CONDITIONING", "parsed_text", "1_img", "2_img", "3_img", "4_img", "bg_img")
    FUNCTION = "encode"
    CATEGORY = "AtSignRef"

    def encode(self, clip, map_config, text, **kwargs):
        # 1. 清理文本：移除所有 @角色名 标记及残留符号
        cleaned_text = self._clean_at_mentions(text)

        # 2. CLIP编码 — 完全复制标准CLIPTextEncode的编码方式
        tokens = clip.tokenize(cleaned_text)
        cond = clip.encode_from_tokens_scheduled(tokens)

        # 3. 无条件转发所有IMAGE输入到对应输出
        #    无论文本中是否@了该角色，都转发
        #    如果某个输入没有连接，输出一个占位零张量
        IMAGE_DTYPE = torch.float32
        IMAGE_PLACEHOLDER = torch.zeros((1, 64, 64, 3), dtype=IMAGE_DTYPE)

        port_map = {
            "1": kwargs.get("1"),
            "2": kwargs.get("2"),
            "3": kwargs.get("3"),
            "4": kwargs.get("4"),
            "background": kwargs.get("background"),
        }

        outputs = [cond, cleaned_text]
        for port_id in ["1", "2", "3", "4", "background"]:
            img = port_map[port_id]
            if img is not None and isinstance(img, torch.Tensor):
                outputs.append(img)
            else:
                outputs.append(IMAGE_PLACEHOLDER)

        return tuple(outputs)

    @staticmethod
    def _clean_at_mentions(text):
        """移除文本中所有 @角色名 标记及残留的 =数字/符号，返回纯净文本"""
        if not text:
            return ""
        # 1. 移除 @后面跟中文/字母/数字/下划线/连字符/点
        cleaned = re.sub(r'@[\w\u4e00-\u9fff_\-\.]+', '', text)
        # 2. 清理残留的 =数字、=bg 等（@标记被移除后 =xxx 会残留）
        cleaned = re.sub(r'=[\w]+', '', cleaned)
        # 3. 清理多余的空白
        cleaned = re.sub(r'\s+', ' ', cleaned).strip()
        return cleaned

    @staticmethod
    def _parse_map_config(config_str):
        """解析映射配置（供前端JS调用）"""
        role_map = {}
        lines = config_str.replace(",", "\n").split("\n")
        for line in lines:
            line = line.strip()
            if not line:
                continue
            m = re.match(r'@(\S+)\s*=\s*(\S+)', line)
            if m:
                role_name = "@" + m.group(1).strip()
                target = m.group(2).strip().lower()
                if target in ("1", "2", "3", "4", "bg"):
                    role_map[role_name] = target
        return role_map

    @staticmethod
    def _scan_at_mentions(text):
        """扫描文本中所有 @角色名"""
        if not text:
            return []
        mentions = re.findall(r'@([\w\u4e00-\u9fff_\-\.]+)', text)
        return ["@" + m for m in mentions]


NODE_CLASS_MAPPINGS = {
    "AtSignCLIPTextEncode": AtSignCLIPTextEncode,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "AtSignCLIPTextEncode": "@ CLIP文本编码 (AtSignRef)",
}
