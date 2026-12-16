import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { colors, type } from "../theme";

export type SheetOption<T extends string> = { value: T; label: string; description?: string; destructive?: boolean };

type OptionSheetProps<T extends string> = {
  visible: boolean;
  title: string;
  message?: string;
  options: SheetOption<T>[];
  onSelect: (value: T) => void;
  onClose: () => void;
};

/**
 * Folha de opções na base da tela (denúncia, mudança de status). Substitui o `Alert` quando há
 * mais de 3 escolhas — o Android mostra no máximo 3 botões num alerta.
 */
export function OptionSheet<T extends string>({ visible, title, message, options, onSelect, onClose }: OptionSheetProps<T>) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.dismiss} onPress={onClose} accessibilityLabel="Fechar" />
        <SafeAreaView edges={["bottom"]} style={styles.sheet}>
          <View style={styles.handle} />
          <Text style={styles.title}>{title}</Text>
          {message ? <Text style={styles.message}>{message}</Text> : null}
          {options.map((option) => (
            <Pressable
              key={option.value}
              onPress={() => onSelect(option.value)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.option, pressed && styles.pressed]}
            >
              <Text style={[styles.optionLabel, option.destructive && styles.destructive]}>{option.label}</Text>
              {option.description ? <Text style={styles.optionDescription}>{option.description}</Text> : null}
            </Pressable>
          ))}
          <Pressable onPress={onClose} accessibilityRole="button" style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}>
            <Text style={styles.cancelText}>Cancelar</Text>
          </Pressable>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(13,13,13,0.35)",
  },
  dismiss: {
    flex: 1,
  },
  sheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 22,
    paddingBottom: 10,
  },
  handle: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.divider,
    marginTop: 8,
    marginBottom: 14,
  },
  title: {
    ...type.section,
    fontSize: 18,
  },
  message: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 19,
    marginTop: 6,
  },
  option: {
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.divider,
  },
  optionLabel: {
    color: colors.text,
    fontSize: 16,
    fontWeight: "600",
  },
  optionDescription: {
    color: colors.muted,
    fontSize: 13,
    marginTop: 2,
  },
  destructive: {
    color: colors.error,
  },
  cancel: {
    alignItems: "center",
    paddingVertical: 16,
  },
  cancelText: {
    color: colors.primary,
    fontSize: 16,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.6,
  },
});
