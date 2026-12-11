import { createElement } from 'react';
import { toast } from 'sonner';
import { ErrorToastActions } from '@/components/ui/error-toast-actions';

const ORDER_CODE_PATTERN = /\b[A-Z]{1,8}\d{4,8}-\d{2,8}(?:\.[A-Z0-9]+)?\b/gi;

export function getSingleOrderCode(message: string): string | null {
  const matches = [...message.matchAll(ORDER_CODE_PATTERN)].map((match) => match[0]);
  const uniqueMatches = [...new Set(matches)];
  return uniqueMatches.length === 1 ? uniqueMatches[0] : null;
}

export interface PaginatedMeta {
  total?: number;
  page?: number;
  limit?: number;
  totalPages?: number;
  hasNextPage?: boolean;
  hasPreviousPage?: boolean;
}

export interface ApiResponse<T = any> {
  statusCode: number;
  message: string;
  data: T;
  meta?: PaginatedMeta;
  silent?: boolean;
  timestamp: string;
}

export interface PaginatedResponse<T> {
  data: T[];
  meta: PaginatedMeta;
}

export interface ApiErrorResponse {
  statusCode: number;
  message: string;
  errors?: Record<string, any> | string[] | string | null;
  timestamp?: string;
  path?: string;
  stack?: string;
}

const ERROR_CODE_TRANSLATIONS: Record<string, string> = {
  incorrectEmailOrPassword: 'Tài khoản hoặc mật khẩu không chính xác. Vui lòng thử lại.',
  notFound: 'Không tìm thấy dữ liệu yêu cầu.',
  incorrectPassword: 'Mật khẩu không chính xác. Vui lòng thử lại.',
  emailNotExists: 'Địa chỉ Email này chưa được đăng ký trong hệ thống.',
  emailAlreadyExists: 'Địa chỉ Email này đã được sử dụng trên hệ thống. Vui lòng dùng email khác.',
  usernameAlreadyExists: 'Tên đăng nhập này đã được sử dụng. Vui lòng chọn tên đăng nhập khác.',
  userReactivated:
    'Tài khoản từng bị xóa trước đây đã được tự động khôi phục và cập nhật thông tin thành công.',
  userNotFound: 'Không tìm thấy thông tin tài khoản.',
  invalidCredentials: 'Thông tin tài khoản hoặc mật khẩu không hợp lệ.',
  tokenExpired: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
  invalidToken: 'Mã xác thực không hợp lệ hoặc đã hết hạn.',
  sessionExpired: 'Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại.',
  unauthorized: 'Bạn chưa đăng nhập hoặc phiên làm việc đã kết thúc.',
  forbidden: 'Bạn không có quyền thực hiện thao tác này.',
  alreadyExists: 'Dữ liệu đã tồn tại trên hệ thống.',
  mustBePositive: 'Giá trị phải lớn hơn 0.',
  isRequired: 'Trường này là bắt buộc.',
  'ThrottlerException: Too Many Requests':
    'Hệ thống đang xử lý nhiều yêu cầu liên tiếp. Vui lòng đợi trong giây lát rồi thử lại.',
  'Too Many Requests':
    'Hệ thống đang xử lý nhiều yêu cầu liên tiếp. Vui lòng đợi trong giây lát rồi thử lại.'
};

/**
 * Extracts and formats a user-friendly error message from any API error or unknown exception.
 * Sanitizes raw technical error codes (e.g., incorrectEmailOrPassword) and prioritizes
 * clear backend messages and localized Vietnamese descriptions.
 */
export function formatApiError(
  error: unknown,
  fallbackMessage = 'Đã xảy ra lỗi. Vui lòng thử lại sau.'
): string {
  if (!error) return fallbackMessage;

  const err = error as any;

  if (err.response?.status === 429) {
    return ERROR_CODE_TRANSLATIONS['Too Many Requests'];
  }

  // Handle Axios error response
  if (err.response?.data) {
    const errorData: ApiErrorResponse = err.response.data;

    if (errorData.statusCode === 429) {
      return ERROR_CODE_TRANSLATIONS['Too Many Requests'];
    }

    // 1. Auth & known technical codes in errors object
    if (
      errorData.errors &&
      typeof errorData.errors === 'object' &&
      !Array.isArray(errorData.errors)
    ) {
      const errorMap = errorMapSafe(errorData.errors);
      const hasAuthCode =
        errorMap.email === 'incorrectEmailOrPassword' ||
        errorMap.password === 'incorrectEmailOrPassword' ||
        errorMap.email === 'notFound' ||
        errorMap.password === 'incorrectPassword' ||
        errorMap.email === 'emailNotExists';

      if (hasAuthCode) {
        if (errorMap.email === 'emailNotExists') {
          return ERROR_CODE_TRANSLATIONS.emailNotExists;
        }
        return errorData.message || ERROR_CODE_TRANSLATIONS.incorrectEmailOrPassword;
      }
    }

    // 2. Prioritize detailed field validation errors if generic validation message was returned
    const isGenericValidationMessage =
      typeof errorData.message === 'string' &&
      (errorData.message.includes('Validation failed') ||
        errorData.message.includes('Dữ liệu không hợp lệ'));

    if (!isGenericValidationMessage) {
      if (typeof errorData.message === 'string' && errorData.message.trim().length > 0) {
        const rawText = errorData.message.trim();
        if (rawText.includes('ThrottlerException') || rawText.includes('Too Many Requests')) {
          return ERROR_CODE_TRANSLATIONS['Too Many Requests'];
        }
        const translatedMsg = ERROR_CODE_TRANSLATIONS[rawText];
        if (translatedMsg) return translatedMsg;
        return rawText;
      } else if (Array.isArray(errorData.message) && errorData.message.length > 0) {
        return errorData.message.map((m) => ERROR_CODE_TRANSLATIONS[m] || m).join(', ');
      }
    }

    // 3. Field validation errors map (translate codes or format nicely)
    if (errorData.errors) {
      if (typeof errorData.errors === 'object' && !Array.isArray(errorData.errors)) {
        const errorValues = Object.entries(errorData.errors)
          .filter(([, msg]) => msg !== null && msg !== undefined && msg !== '')
          .map(([field, msg]) => {
            const rawMsg = Array.isArray(msg) ? msg.join(', ') : String(msg);
            const localizedMsg = ERROR_CODE_TRANSLATIONS[rawMsg] || rawMsg;
            return `${field}: ${localizedMsg}`;
          });

        if (errorValues.length > 0) {
          return errorValues.join(' | ');
        }
      } else if (Array.isArray(errorData.errors) && errorData.errors.length > 0) {
        return errorData.errors.map((e) => ERROR_CODE_TRANSLATIONS[e] || e).join(', ');
      } else if (typeof errorData.errors === 'string' && errorData.errors.trim().length > 0) {
        return ERROR_CODE_TRANSLATIONS[errorData.errors.trim()] || errorData.errors;
      }
    }

    // Fallback to errorData.message if generic message had no detailed field errors
    if (typeof errorData.message === 'string' && errorData.message.trim().length > 0) {
      const translatedMsg = ERROR_CODE_TRANSLATIONS[errorData.message.trim()];
      return translatedMsg || errorData.message.trim();
    }
  }

  // Handle standard JavaScript Error
  if (err instanceof Error && err.message) {
    if (err.message === 'Network Error') {
      return 'Không thể kết nối đến máy chủ. Vui lòng kiểm tra lại kết nối mạng.';
    }
    if (err.message.includes('ThrottlerException') || err.message.includes('Too Many Requests')) {
      return ERROR_CODE_TRANSLATIONS['Too Many Requests'];
    }
    return err.message;
  }

  if (typeof err === 'string') {
    return ERROR_CODE_TRANSLATIONS[err] || err;
  }

  return fallbackMessage;
}

function errorMapSafe(obj: unknown): Record<string, any> {
  return obj && typeof obj === 'object' ? (obj as Record<string, any>) : {};
}

/**
 * Displays a standardized toast error notification using Sonner.
 */
export function showApiErrorToast(
  error: unknown,
  fallbackMessage = 'Đã xảy ra lỗi. Vui lòng thử lại sau.'
): void {
  showErrorToast(formatApiError(error, fallbackMessage));
}

export function showErrorToast(message: string): void {
  toast.error(message, {
    description: createElement(ErrorToastActions, {
      message,
      orderCode: getSingleOrderCode(message)
    }),
    duration: 12_000
  });
}

/**
 * Displays a standardized toast success notification using Sonner.
 */
export function showApiSuccessToast(message: string): void {
  toast.success(message);
}
