import { fireEvent, render, screen } from '@testing-library/react-native';
import { createRef, type ComponentRef } from 'react';
import { StyleSheet, TextInput } from 'react-native';

import { TextField } from '../../src/components/ui/TextField';
import { colors } from '../../src/theme';

jest.mock('@expo/vector-icons/Ionicons', () => {
  const { createElement } = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: { name: string }) =>
      createElement(View, { ...props, testID: `icon-${props.name}` }),
  };
});

const hidden = { includeHiddenElements: true };

const inputStyle = () => StyleSheet.flatten(screen.getByLabelText('Email').props.style);

it('is found by its label, which is also visible, and has no error', async () => {
  await render(<TextField label="Email" />);

  const input = screen.getByLabelText('Email');
  expect(screen.getByText('Email')).toBeTruthy();
  expect(input.props.accessibilityHint).toBeUndefined();
  expect(screen.queryByText('Email belum diisi', hidden)).toBeNull();
  expect(screen.queryByTestId('icon-alert-circle', hidden)).toBeNull();
  expect(inputStyle().minHeight).toBeGreaterThanOrEqual(44);
});

it('shows the error with an icon, a hint and a polite live region', async () => {
  const view = await render(<TextField label="Email" />);
  await view.rerender(<TextField label="Email" error="Email belum diisi" />);

  const message = screen.getByText('Email belum diisi');
  expect(screen.getByTestId('icon-alert-circle', hidden).props.accessible).toBe(false);
  expect(screen.getByLabelText('Email').props.accessibilityHint).toBe('Email belum diisi');
  expect(message.parent?.parent?.props.accessibilityLiveRegion).toBe('polite');
});

it('treats an empty error as no error', async () => {
  await render(<TextField label="Email" error="" accessibilityHint="Alamat email kamu" />);

  expect(screen.queryByTestId('icon-alert-circle', hidden)).toBeNull();
  expect(screen.getByLabelText('Email').props.accessibilityHint).toBe('Alamat email kamu');
});

it('forwards input events and darkens the edge while focused', async () => {
  const handlers = { onChangeText: jest.fn(), onFocus: jest.fn(), onBlur: jest.fn() };
  await render(<TextField label="Email" {...handlers} />);
  const input = screen.getByLabelText('Email');
  expect(inputStyle().borderColor).toBe(colors.borderStrong);
  expect(input.props.placeholderTextColor).toBe(colors.textMuted);

  await fireEvent(input, 'focus');
  expect(inputStyle().borderColor).toBe(colors.text);
  await fireEvent.changeText(input, 'bukan-email');
  await fireEvent(input, 'blur');

  expect(inputStyle().borderColor).toBe(colors.borderStrong);
  expect(handlers.onChangeText).toHaveBeenCalledWith('bukan-email');
  expect(handlers.onFocus).toHaveBeenCalledTimes(1);
  expect(handlers.onBlur).toHaveBeenCalledTimes(1);
});

it('forwards the ref to the TextInput', async () => {
  const ref = createRef<ComponentRef<typeof TextInput>>();
  await render(<TextField ref={ref} label="Email" />);

  expect(typeof ref.current?.focus).toBe('function');
  // The ref is the input itself, not a wrapper.
  expect((ref.current as unknown as { props: object }).props).toMatchObject({
    accessibilityLabel: 'Email',
  });
});

it('gives a multiline field a minimum height of at least 88 (F1-2 criterion 8)', async () => {
  await render(<TextField label="Email" multiline />);

  expect(inputStyle().minHeight).toBeGreaterThanOrEqual(88);
  expect(inputStyle().height).toBeUndefined();
  expect(inputStyle().textAlignVertical).toBe('top');
});
